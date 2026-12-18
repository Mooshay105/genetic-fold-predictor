import { testClearance, testProvider } from "./screening-fixture";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { NO_SCREENING_PROVIDER, SCREENING_FAILED, ScreeningPolicy, ScreeningProvider, ScreeningRequest } from "../../utils/biosecurity";
import { Job, JobChain, ServerInfo } from "../../utils/fold-server-api";
import { boltzArgs, findModel, missingBoltzMessage, toBoltzYaml } from "./boltz";
import { loadConfig } from "./config";
import { DEFAULT_ORIGINS, MAX_BODY_BYTES, createHandler } from "./http";
import { JobQueue } from "./queue";
import { JobStore } from "./store";

const TOKEN = "test-token-0123456789";
const ORIGIN = "https://protein-fold-predictor.malcolmjh.com";
const protein: JobChain = { id: "A", type: "protein", sequence: "MGREEPLNHV" };
const dna: JobChain = { id: "B", type: "dna", sequence: "ACGT" };

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-test-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

type Pending = { id: string; resolve: (text: string) => void; reject: (error: Error) => void; signal: AbortSignal };

function setup(msaMode?: "none" | "local", limits = {}) {
	const pending: Pending[] = [];
	const store = new JobStore(dir, limits);
	const queue = new JobQueue(store, (id, _chains, signal) =>
		new Promise((resolve, reject) => {
			pending.push({ id, resolve, reject, signal });
			signal.addEventListener("abort", () => reject(new Error("aborted")));
		}),
		undefined,
		{ requiredProvider: testProvider.name, defaultMsaServer: msaMode === "local" },
	);
	const handle = createHandler({ screening: { provider: testProvider }, store, queue, msaMode, msaHost: msaMode === "local" ? "msa.example.test" : undefined, users: { second: "second-owner-test-token" }, token: TOKEN, origins: [ORIGIN], version: "0.0.0" });
	const call = async (method: string, path: string, body?: unknown, token = TOKEN) => {
		const response = await handle(
			new Request(`http://localhost:8765${path}`, {
				method,
				headers: { Authorization: `Bearer ${token}`, Origin: ORIGIN },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
		const text = await response.text();
		return { status: response.status, headers: response.headers, body: text ? JSON.parse(text) : undefined };
	};
	return { store, queue, handle, pending, call };
}

test("writes Boltz YAML with single-sequence MSAs for proteins", () => {
	expect(toBoltzYaml([protein, dna], false)).toBe(
		'version: 1\nsequences:\n  - protein:\n      id: "A"\n      sequence: "MGREEPLNHV"\n      msa: empty\n  - dna:\n      id: "B"\n      sequence: "ACGT"\n',
	);
	expect(toBoltzYaml([protein], true)).not.toContain("msa: empty");
});

test("writes RNA chains without an MSA and quotes YAML 1.1 keywords", () => {
	const rna: JobChain = { id: "C", type: "rna", sequence: "ACGU" };
	expect(toBoltzYaml([rna], false)).toBe('version: 1\nsequences:\n  - rna:\n      id: "C"\n      sequence: "ACGU"\n');
	const tricky: JobChain[] = [
		{ id: "N", type: "protein", sequence: "NO" },
		{ id: "Y", type: "protein", sequence: "YES" },
		{ id: "a", type: "protein", sequence: "NAN" },
	];
	const yaml = toBoltzYaml(tricky, true);
	expect(yaml).toContain('      id: "N"\n      sequence: "NO"\n');
	expect(yaml).toContain('      id: "Y"\n      sequence: "YES"\n');
	expect(yaml).toContain('      id: "a"\n      sequence: "NAN"\n');
});

test("explains a boltz script whose venv Python is gone", () => {
	const script = join(dir, "boltz");
	writeFileSync(script, `#!${join(dir, "moved-env", "bin", "python")}\nimport boltz\n`);
	expect(missingBoltzMessage(script)).toContain("does not");
	expect(missingBoltzMessage(script)).toContain("moved-env");
	expect(missingBoltzMessage(join(dir, "nowhere"))).toContain("Could not find");
});

test("passes the accelerator and MSA server flags to boltz", () => {
	const base = { command: "boltz", accelerator: "cpu" as const, msaServer: true, workDir: dir };
	expect(() => boltzArgs("in.yaml", "out", base, { msaMode: "server" })).toThrow("URL");
	expect(boltzArgs("in.yaml", "out", { ...base, msaServerUrl: "https://msa.example.test" })).not.toContain("--use_msa_server");
	const admin = { ...base, msaServerUrl: "https://msa.example.test" };
	const args = boltzArgs("in.yaml", "out", admin, { msaMode: "server" });
	expect(args[args.indexOf("--msa_server_url") + 1]).toBe(admin.msaServerUrl);
	expect(boltzArgs("in.yaml", "out", { ...admin, msaServer: false }, { msaMode: "server" })).not.toContain("--use_msa_server");
	expect(boltzArgs("in.yaml", "out", admin, { msaMode: "single" })).not.toContain("--use_msa_server");
	expect(args.slice(0, 2)).toEqual(["predict", "in.yaml"]);
	expect(args).toContain("--use_msa_server");
	expect(args[args.indexOf("--accelerator") + 1]).toBe("cpu");
});

test("finds the top-ranked model in Boltz's output folder", () => {
	const predictions = join(dir, "out", "boltz_results_x", "predictions", "x");
	mkdirSync(predictions, { recursive: true });
	writeFileSync(join(predictions, "x_model_0.cif"), "data_x");
	expect(findModel(join(dir, "out"))).toBe(join(predictions, "x_model_0.cif"));
});

test("keeps the token between starts and replaces it on rotate", () => {
	const first = loadConfig(dir).token;
	expect(loadConfig(dir).token).toBe(first);
	expect(loadConfig(dir, true).token).not.toBe(first);
});

test("rejects requests without the right token", async () => {
	const { call } = setup();
	expect((await call("GET", "/api/jobs", undefined, "wrong")).status).toBe(401);
	expect((await call("GET", "/api/info")).status).toBe(200);
});

test("answers CORS preflights for allowed origins only", async () => {
	const { store, queue } = setup();
	const handle = createHandler({ screening: { provider: testProvider }, store, queue, token: TOKEN, origins: [ORIGIN], version: "0.0.0" });
	const allowed = await handle(new Request("http://localhost:8765/api/jobs", { method: "OPTIONS", headers: { Origin: ORIGIN } }));
	expect(allowed.headers.get("Access-Control-Allow-Origin")).toBe(ORIGIN);
	const other = await handle(new Request("http://localhost:8765/api/jobs", { method: "OPTIONS", headers: { Origin: "https://evil.example" } }));
	expect(other.headers.get("Access-Control-Allow-Origin")).toBeNull();
	const pna = { "Access-Control-Request-Private-Network": "true" };
	const allowedPna = await handle(
		new Request("http://localhost:8765/api/jobs", { method: "OPTIONS", headers: { Origin: ORIGIN, ...pna } }),
	);
	expect(allowedPna.headers.get("Access-Control-Allow-Private-Network")).toBe("true");
	const otherPna = await handle(
		new Request("http://localhost:8765/api/jobs", { method: "OPTIONS", headers: { Origin: "https://evil.example", ...pna } }),
	);
	expect(otherPna.headers.get("Access-Control-Allow-Private-Network")).toBeNull();
});

test("queues jobs, runs them in order and serves the structure", async () => {
	const { call, pending, queue } = setup();
	const first = await call("POST", "/api/jobs", { name: "first", chains: [protein] });
	expect(first.status).toBe(201);
	const second = await call("POST", "/api/jobs", { name: "second", chains: [protein, dna] });
	expect(second.body.status).toBe("queued");
	expect(second.body.position).toBe(1);
	expect((await call("GET", `/api/jobs/${first.body.id}`)).body.status).toBe("running");
	expect((await call("GET", `/api/jobs/${first.body.id}/structure`)).status).toBe(409);

	pending[0].resolve("data_first");
	await queue.idle();
	expect((await call("GET", `/api/jobs/${first.body.id}`)).body.status).toBe("done");
	expect((await call("GET", `/api/jobs/${first.body.id}/structure`)).body).toEqual({ text: "data_first", format: "cif" });
	expect(pending[1].id).toBe(second.body.id);
	expect((await call("PATCH", `/api/jobs/${first.body.id}`, { name: "late" })).status).toBe(409);
});

test("rejects invalid jobs", async () => {
	const { call } = setup();
	expect((await call("POST", "/api/jobs", { name: "x", chains: [] })).status).toBe(400);
	expect((await call("POST", "/api/jobs", { name: "", chains: [protein] })).status).toBe(400);
	const bad = await call("POST", "/api/jobs", { name: "x", chains: [{ id: "A", type: "dna", sequence: "MGRE" }] });
	expect(bad.status).toBe(400);
	expect(bad.body.error).toContain("not valid dna");
});

test("editing a running job stops it and puts it back in the queue", async () => {
	const { call, pending } = setup();
	const job = (await call("POST", "/api/jobs", { name: "edit me", chains: [protein] })).body as Job;
	expect(pending).toHaveLength(1);

	const edited = await call("PATCH", `/api/jobs/${job.id}`, { name: "edited", chains: [protein, dna] });
	expect(edited.status).toBe(200);
	expect(pending[0].signal.aborted).toBe(true);
	expect(edited.body.name).toBe("edited");
	expect(edited.body.chains).toHaveLength(2);
	expect(edited.body.status).toBe("running");
	expect(pending).toHaveLength(2);
});

test("a failed job can be edited and retried, or deleted", async () => {
	const { call, pending, queue } = setup();
	const job = (await call("POST", "/api/jobs", { name: "flaky", chains: [protein] })).body as Job;
	pending[0].reject(new Error("out of memory"));
	await queue.idle();
	const failed = (await call("GET", `/api/jobs/${job.id}`)).body as Job;
	expect(failed.status).toBe("failed");
	expect(failed.error).toBe("out of memory");

	const retried = (await call("PATCH", `/api/jobs/${job.id}`, {})).body as Job;
	expect(retried.status).toBe("running");
	expect(retried.error).toBeUndefined();

	expect((await call("DELETE", `/api/jobs/${job.id}`)).status).toBe(204);
	expect(pending[1].signal.aborted).toBe(true);
	expect((await call("GET", `/api/jobs/${job.id}`)).status).toBe(404);
});

test("jobs survive a restart, and a running job goes back in the queue", async () => {
	const { call } = setup();
	const job = (await call("POST", "/api/jobs", { name: "persist", chains: [protein] })).body as Job;
	const reopened = new JobStore(dir).get(job.id);
	expect(reopened?.status).toBe("queued");
	expect(reopened?.chains).toEqual([protein]);
});

test("rejects PATCH with 409 when the job finishes while the request body is read", async () => {
	const { handle, call, pending, queue, store } = setup();
	const job = (await call("POST", "/api/jobs", { name: "race", chains: [protein] })).body as Job;
	const stream = new ReadableStream<Uint8Array>({
		async start(controller) {
			pending[0].resolve("data_finished");
			await queue.idle();
			controller.enqueue(new TextEncoder().encode(JSON.stringify({ name: "late", chains: [protein, dna] })));
			controller.close();
		},
	});
	const response = await handle(
		new Request(`http://localhost:8765/api/jobs/${job.id}`, {
			method: "PATCH",
			headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN },
			body: stream,
		}),
	);
	expect(response.status).toBe(409);
	expect(store.get(job.id)?.status).toBe("done");
	expect(store.readResult(job.id)).toBe("data_finished");
});

test("rejects PATCH with 409 or 404 when the job completes or disappears during queue.stop", async () => {
	const store = new JobStore(dir);
	const doneJob = store.create("finishing", [protein]);
	store.update(doneJob.id, { status: "running" });
	const goneJob = store.create("vanishing", [protein]);
	store.update(goneJob.id, { status: "running" });
	let running: string | undefined = doneJob.id;
	const fakeQueue = {
		wake() {},
		runningId: () => running,
		runningIds: () => (running ? [running] : []),
		isRunning: (id: string) => running === id,
		async stop(id: string) {
			if (running !== id) return;
			running = undefined;
			if (id === doneJob.id) store.update(id, { status: "done" });
			if (id === goneJob.id) store.delete(id);
		},
	} as unknown as JobQueue;
	const handle = createHandler({ screening: { provider: testProvider }, store, queue: fakeQueue, token: TOKEN, origins: [ORIGIN], version: "0.0.0" });

	const doneResponse = await handle(
		new Request(`http://localhost:8765/api/jobs/${doneJob.id}`, {
			method: "PATCH",
			headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN },
			body: JSON.stringify({ chains: [protein, dna] }),
		}),
	);
	expect(doneResponse.status).toBe(409);
	expect(store.get(doneJob.id)?.status).toBe("done");
	expect(store.get(doneJob.id)?.chains).toEqual([protein]);

	running = goneJob.id;
	const goneResponse = await handle(
		new Request(`http://localhost:8765/api/jobs/${goneJob.id}`, {
			method: "PATCH",
			headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN },
			body: JSON.stringify({ chains: [protein, dna] }),
		}),
	);
	expect(goneResponse.status).toBe(404);
	expect(store.get(goneJob.id)).toBeUndefined();
});

test("concurrent PATCH requests on a running job stop the intermediate run and keep the last edit", async () => {
	const runs: { chains: JobChain[]; signal: AbortSignal; finish: () => void }[] = [];
	const store = new JobStore(dir);
	const queue = new JobQueue(store, (_id, chains, signal) =>
		new Promise((resolve, reject) => {
			runs.push({
				chains,
				signal,
				finish: () => (signal.aborted ? reject(new Error("aborted")) : resolve("data_final")),
			});
		}),
		undefined,
		{ requiredProvider: testProvider.name },
	);
	const handle = createHandler({ screening: { provider: testProvider }, store, queue, token: TOKEN, origins: [ORIGIN], version: "0.0.0" });
	const call = async (method: string, path: string, body?: unknown) => {
		const response = await handle(
			new Request(`http://localhost:8765${path}`, {
				method,
				headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : undefined };
	};

	const job = (await call("POST", "/api/jobs", { name: "initial", chains: [protein] })).body as Job;
	expect(runs).toHaveLength(1);

	const patchA = call("PATCH", `/api/jobs/${job.id}`, { name: "first", chains: [protein, dna] });
	const patchB = call("PATCH", `/api/jobs/${job.id}`, { name: "second", chains: [dna] });
	await Bun.sleep(5);
	expect(runs[0].signal.aborted).toBe(true);

	runs[0].finish();
	await Bun.sleep(5);
	expect(runs).toHaveLength(2);
	expect(runs[1].signal.aborted).toBe(true);

	runs[1].finish();
	const [resA, resB] = await Promise.all([patchA, patchB]);
	expect(resA.status).toBe(200);
	expect(resB.status).toBe(200);
	expect(runs).toHaveLength(3);
	expect(runs[2].signal.aborted).toBe(false);
	expect(runs[2].chains).toEqual([dna]);
	expect(store.get(job.id)?.name).toBe("second");
	expect(store.get(job.id)?.chains).toEqual([dna]);
	expect(queue.runningId()).toBe(job.id);
});

test("concurrent PATCH and DELETE on a running job stop any restarted run before deleting", async () => {
	const runs: { chains: JobChain[]; signal: AbortSignal; finish: () => void }[] = [];
	const store = new JobStore(dir);
	const queue = new JobQueue(store, (_id, chains, signal) =>
		new Promise((resolve, reject) => {
			runs.push({
				chains,
				signal,
				finish: () => (signal.aborted ? reject(new Error("aborted")) : resolve("data_final")),
			});
		}),
		undefined,
		{ requiredProvider: testProvider.name },
	);
	const handle = createHandler({ screening: { provider: testProvider }, store, queue, token: TOKEN, origins: [ORIGIN], version: "0.0.0" });
	const call = async (method: string, path: string, body?: unknown) => {
		const response = await handle(
			new Request(`http://localhost:8765${path}`, {
				method,
				headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : undefined };
	};

	const job = (await call("POST", "/api/jobs", { name: "initial", chains: [protein] })).body as Job;
	expect(runs).toHaveLength(1);

	const patchReq = call("PATCH", `/api/jobs/${job.id}`, { name: "restarted", chains: [protein, dna] });
	await Bun.sleep(5);
	const deleteReq = call("DELETE", `/api/jobs/${job.id}`);
	await Bun.sleep(5);
	expect(runs[0].signal.aborted).toBe(true);

	runs[0].finish();
	await Bun.sleep(5);
	expect(runs).toHaveLength(2);
	expect(runs[1].signal.aborted).toBe(true);

	runs[1].finish();
	const [patchRes, deleteRes] = await Promise.all([patchReq, deleteReq]);
	expect(patchRes.status).toBe(200);
	expect(deleteRes.status).toBe(204);
	expect(store.get(job.id)).toBeUndefined();
	expect(queue.runningId()).toBeUndefined();
	expect(runs).toHaveLength(2);

	const second = (await call("POST", "/api/jobs", { name: "second", chains: [protein] })).body as Job;
	expect(runs).toHaveLength(3);
	const delFirst = call("DELETE", `/api/jobs/${second.id}`);
	const patchSecond = call("PATCH", `/api/jobs/${second.id}`, { name: "late", chains: [dna] });
	await Bun.sleep(5);
	runs[2].finish();
	const [delFirstRes, patchSecondRes] = await Promise.all([delFirst, patchSecond]);
	expect(delFirstRes.status).toBe(204);
	expect(patchSecondRes.status).toBe(404);
	expect(store.get(second.id)).toBeUndefined();
	expect(runs).toHaveLength(3);
});

test("measures request body size in UTF-8 bytes against MAX_BODY_BYTES", async () => {
	const { call } = setup();
	const text = "é".repeat(Math.floor(MAX_BODY_BYTES / 2) + 10);
	expect(text.length).toBeLessThan(MAX_BODY_BYTES);
	expect(Buffer.byteLength(text, "utf8")).toBeGreaterThan(MAX_BODY_BYTES);
	const response = await call("POST", "/api/jobs", { name: text, chains: [protein] });
	expect(response.status).toBe(413);
});

test("reports available engines and validates per-job local model", async () => {
	const store = new JobStore(dir);
	const seenModels: (string | undefined)[] = [];
	const queue = new JobQueue(store, async (_id, _chains, _signal, extra) => {
		seenModels.push(extra?.model);
		return {
			text: "ATOM      1  CA  MET A   1       1.000   2.000   3.000  1.00 90.00           C  \nEND\n",
			format: "pdb",
			models: [{ index: 0, text: "ATOM      1  CA  MET A   1       1.000   2.000   3.000  1.00 90.00           C  \nEND\n", format: "pdb" }],
		};
	}, undefined, { requiredProvider: testProvider.name });
	const handle = createHandler({ screening: { provider: testProvider },
		store,
		queue,
		token: TOKEN,
		origins: [ORIGIN],
		version: "0.0.0",
		engines: ["boltz2", "boltz1", "chai1", "esmfold"],
	});
	const call = async (method: string, path: string, body?: unknown) => {
		const response = await handle(
			new Request(`http://localhost:8765${path}`, {
				method,
				headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
		const text = await response.text();
		return { status: response.status, body: text ? JSON.parse(text) : undefined };
	};

	const info = await call("GET", "/api/info");
	expect(info.status).toBe(200);
	expect(info.body.engines).toEqual(["boltz2", "boltz1", "chai1", "esmfold"]);

	expect((await call("POST", "/api/jobs", { name: "bad", model: "openfold2", chains: [protein] })).status).toBe(400);
	expect((await call("POST", "/api/jobs", { name: "bad-dna", model: "esmfold", chains: [dna] })).status).toBe(400);

	const notInstalled = await call("POST", "/api/jobs", { name: "nope", model: "protenix", chains: [protein] });
	expect(notInstalled.status).toBe(400);
	expect(notInstalled.body.error).toContain("not installed on this server");

	expect(notInstalled.body.error).toContain("fold-server engines install");
	const alphafold = await call("POST", "/api/jobs", { name: "af", model: "alphafold3", chains: [protein] });
	expect(alphafold.status).toBe(400);
	expect(alphafold.body.error).toContain("--alphafold3");

	const created = await call("POST", "/api/jobs", { name: "fast", model: "esmfold", chains: [protein] });
	expect(created.status).toBe(201);
	expect(created.body.model).toBe("esmfold");
	await queue.idle();
	expect(seenModels).toEqual(["esmfold"]);

	const structure = await call("GET", `/api/jobs/${created.body.id}/structure`);
	expect(structure.status).toBe(200);
	expect(structure.body.format).toBe("pdb");

	const waiting = store.create("waiting", [protein], { model: "esmfold" });
	const patched = await call("PATCH", `/api/jobs/${waiting.id}`, { model: "protenix" });
	expect(patched.status).toBe(400);
	expect(patched.body.error).toContain("not installed on this server");
	expect(structure.body.provenance.model).toBe("esmfold");
});

test("lets the site call the API from its new and old hostnames", () => {
	expect(DEFAULT_ORIGINS).toEqual([
		"https://protein-fold-predictor.malcolmjh.com",
		"https://genetic-fold-predictor.malcolmjh.com",
	]);
});

test("disabled MSA rejects new requests, edits, retries and restored jobs before execution", async () => {
	const { store, queue, pending, call } = setup("none");
	const options = { msaMode: "server" as const };
	for (const model of [undefined, "boltz2"]) {
		const response = await call("POST", "/api/jobs", { name: "x", chains: [protein], model, options });
		expect(response.status).toBe(400);
	}
	expect(store.list()).toHaveLength(0);
	const job = store.create("old", [protein], testClearance);
	const path = "/api/jobs/" + job.id;
	expect((await call("PATCH", path, { options })).status).toBe(400);
	expect(store.get(job.id)?.options).toBeUndefined();
	store.update(job.id, { options, status: "failed" });
	expect((await call("POST", path + "/retry")).status).toBe(400);
	expect(store.get(job.id)?.status).toBe("failed");
	store.update(job.id, { status: "queued" });
	queue.wake();
	expect(store.get(job.id)?.status).toBe("failed");
	expect(pending).toHaveLength(0);
	await queue.close();
});

test("configured MSA ignores job destinations and checks the effective model on edits", async () => {
	const { queue, call } = setup("local");
	const options = { msaMode: "server", msaServerUrl: "https://other.example.test" };
	const body = { name: "x", chains: [protein], options };
	for (const model of ["protenix", "openfold3"]) {
		expect((await call("POST", "/api/jobs", { ...body, model })).status).toBe(400);
	}
	expect((await call("GET", "/api/info")).body).toMatchObject({ msaMode: "local", msaHost: "msa.example.test" });
	const created = await call("POST", "/api/jobs", body);
	expect(created.status).toBe(201);
	expect(created.body.options).toEqual({ msaMode: "server" });
	const path = "/api/jobs/" + created.body.id;
	expect((await call("PATCH", path, { model: "protenix" })).status).toBe(400);
	expect((await call("POST", "/api/jobs", { ...body, model: "chai1" })).status).toBe(201);
	await queue.close();
});

test("requests without server MSA queue when MSA is disabled, and the retired nvidia mode is refused", async () => {
	const { queue, call } = setup();
	for (const options of [undefined, { msaMode: "single" }]) {
		expect((await call("POST", "/api/jobs", { name: "old", chains: [protein], options })).status).toBe(201);
	}
	expect((await call("POST", "/api/jobs", { name: "old", chains: [protein], options: { msaMode: "nvidia" } })).status).toBe(400);
	expect((await call("GET", "/api/info")).body.msaHost).toBeUndefined();
	await queue.close();
});

test("reports and enforces waiting limits for creates, edits and retries", async () => {
	const limits = { maxQueued: 2, maxQueuedPerOwner: 1 };
	const { store, queue, call } = setup("none", limits);
	expect((await call("GET", "/api/info")).body).toMatchObject({ ...limits, maxJobMinutes: 120 });
	const body = { name: "job", chains: [protein] };
	const running = (await call("POST", "/api/jobs", body)).body;
	const waiting = (await call("POST", "/api/jobs", body)).body;
	const rejected = await call("POST", "/api/jobs", body);
	expect(rejected.status).toBe(429);
	expect(rejected.body.error).toContain("per-owner");
	expect((await call("PATCH", "/api/jobs/" + waiting.id, body)).status).toBe(200);
	expect((await call("PATCH", "/api/jobs/" + running.id, body)).status).toBe(429);
	expect(queue.isRunning(running.id)).toBe(true);
	expect((await call("POST", "/api/jobs", body, "second-owner-test-token")).status).toBe(201);
	expect((await call("POST", "/api/jobs", body)).body.error).toContain("server queue");
	const failed = store.create("failed", [protein]);
	store.update(failed.id, { status: "failed" });
	expect((await call("POST", "/api/jobs/" + failed.id + "/retry")).status).toBe(429);
	expect((await call("PATCH", "/api/jobs/" + failed.id, body)).status).toBe(429);
	expect(store.get(failed.id)?.status).toBe("failed");
	await queue.close();
});

test("the kill switch pauses existing work and blocks admission while keeping status available", async () => {
	const previous = process.env.WORK_KILL_SWITCH;
	const { call, queue, pending, store } = setup();
	try {
		process.env.WORK_KILL_SWITCH = "1";
		const waiting = store.create("paused", [protein]);
		queue.wake();
		expect(pending).toHaveLength(0);
		expect(store.get(waiting.id)?.status).toBe("queued");
		expect((await call("POST", "/api/jobs", { name: "new", chains: [protein] })).status).toBe(503);
		expect((await call("GET", "/api/info")).status).toBe(200);
	} finally {
		if (previous === undefined) delete process.env.WORK_KILL_SWITCH;
		else process.env.WORK_KILL_SWITCH = previous;
		await queue.close();
	}
});

function screenedHandler(screening?: ScreeningPolicy, screeningInputs?: ServerInfo["screeningInputs"]) {
	const store = new JobStore(mkdtempSync(join(dir, "screened-")));
	const queue = new JobQueue(store, (_id, _chains, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))), undefined, { requiredProvider: screening?.provider?.name });
	const handle = createHandler({ screeningInputs, ...(screening ? { screening } : {}), store, queue, token: TOKEN, origins: [ORIGIN], version: "0.0.0" });
	const call = async (method: string, path: string, body?: unknown) => {
		const response = await handle(
			new Request(`http://localhost:8765${path}`, {
				method,
				headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
		return { status: response.status, body: await response.json() };
	};
	return { store, queue, call };
}

test("advertised input types are independent of provider configuration and never authorize jobs", async () => {
	for (const policy of [undefined, { provider: testProvider }]) {
		const { queue, call } = screenedHandler(policy, ["dna"]);
		try {
			const { body } = await call("GET", "/api/info");
			expect(body.screeningInputs).toEqual(["dna"]);
			expect(body.screening).toBe(policy ? "provider" : "required");
			if (!policy) expect((await call("POST", "/api/jobs", { name: "x", chains: [dna] })).status).toBe(503);
		} finally {
			await queue.close();
		}
	}
});

test("legacy environment settings cannot authorize CLI submissions or retries", () => {
	const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));
	const file = join(dir, "test.fasta");
	writeFileSync(file, ">test\n" + protein.sequence + "\n");
	const store = new JobStore(dir);
	const job = store.create("old", [protein]);
	store.update(job.id, { status: "failed" });
	for (const args of [["submit", file], ["retry", job.id]]) {
		const result = spawnSync(process.execPath, [cli, ...args, "--data-dir", dir], {
			cwd: dir,
			encoding: "utf8",
			env: { HOME: dir, FOLD_SERVER_ALLOW_UNSCREENED: "1", BIOSECURITY_ALLOW_UNSCREENED: "1" },
		});
		expect(result.status).toBe(1);
		expect(result.stderr).toContain(NO_SCREENING_PROVIDER);
	}
	const saved = new JobStore(dir, { readOnly: true });
	expect(saved.list()).toHaveLength(1);
	expect(saved.get(job.id)?.status).toBe("failed");
});

test("no provider blocks submission, retry and chain edits even with a legacy opt-out", async () => {
	const legacy = { allowUnscreened: true, timeoutMs: 10 };
	for (const policy of [undefined, legacy]) {
		const { store, queue, call } = screenedHandler(policy);
		const unavailable = { status: 503, body: { error: NO_SCREENING_PROVIDER } };
		expect(await call("POST", "/api/jobs", { name: "x", chains: [protein] })).toEqual(unavailable);
		expect(store.list()).toEqual([]);
		expect((await call("GET", "/api/info")).body.screening).toBe("required");
		const job = store.create("old", [protein]);
		const path = "/api/jobs/" + job.id;
		expect(await call("PATCH", path, { chains: [dna] })).toEqual(unavailable);
		expect(store.get(job.id)?.chains).toEqual([protein]);
		store.update(job.id, { status: "failed" });
		expect(await call("POST", path + "/retry")).toEqual(unavailable);
		expect(store.get(job.id)?.status).toBe("failed");
		await queue.close();
	}
});

test("an explicit screening outage returns 503 without exposing provider details or queueing work", async () => {
	const { store, queue, call } = screenedHandler({
		provider: {
			name: "example",
			screen: async () => ({ allowed: false, unavailable: true, reason: "private diagnostic" }),
		},
	});
	const response = await call("POST", "/api/jobs", { name: "x", chains: [protein] });
	expect(response).toEqual({ status: 503, body: { error: SCREENING_FAILED } });
	expect(store.list()).toEqual([]);
	await queue.close();
});

test("sends sequences to the provider, records its reference, and screens retries again", async () => {
	const seen: ScreeningRequest[] = [];
	let allow = true;
	const provider: ScreeningProvider = {
		name: "example",
		screen: async (request) => {
			seen.push(request);
			return allow ? { allowed: true, provider: "example", reference: `ref-${seen.length}` } : { allowed: false, reason: "Sequence of concern." };
		},
	};
	const { store, queue, call } = screenedHandler({ provider });
	const created = await call("POST", "/api/jobs", { name: "x", chains: [protein, dna] });
	expect(created.status).toBe(201);
	expect(created.body.screening).toMatchObject({ provider: "example", reference: "ref-1" });
	expect(seen[0]).toEqual({
		kind: "fold",
		sequences: [
			{ id: "A", type: "protein", sequence: "MGREEPLNHV" },
			{ id: "B", type: "dna", sequence: "ACGT" },
		],
	});
	expect((await call("GET", "/api/info")).body.screening).toBe("provider");

	await call("POST", `/api/jobs/${created.body.id}/cancel`);
	allow = false;
	const retried = await call("POST", `/api/jobs/${created.body.id}/retry`);
	expect(retried).toEqual({ status: 403, body: { error: "Sequence of concern." } });
	expect(store.get(created.body.id)?.status).toBe("cancelled");
	const refused = await call("POST", "/api/jobs", { name: "y", chains: [protein] });
	expect(refused.status).toBe(403);
	expect(store.list()).toHaveLength(1);
	await queue.close();
});

test("screens edited chains, requeued jobs and queued jobs without a record, and leaves a refused job unchanged", async () => {
	let allow = true;
	let calls = 0;
	const provider: ScreeningProvider = {
		name: "example",
		screen: async () => {
			calls += 1;
			return allow ? { allowed: true, provider: "example", reference: `ref-${calls}` } : { allowed: false, reason: "Sequence of concern." };
		},
	};
	const { store, queue, call } = screenedHandler({ provider });
	const running = (await call("POST", "/api/jobs", { name: "first", chains: [dna] })).body.id;
	const id = (await call("POST", "/api/jobs", { name: "x", chains: [dna] })).body.id;
	expect(store.get(id)?.status).toBe("queued");

	expect((await call("PATCH", `/api/jobs/${id}`, { name: "renamed" })).body.screening).toMatchObject({ reference: "ref-2" });
	expect(calls).toBe(2);

	allow = false;
	expect(await call("PATCH", `/api/jobs/${id}`, { chains: [protein] })).toEqual({ status: 403, body: { error: "Sequence of concern." } });
	expect(store.get(id)).toMatchObject({ status: "queued", name: "renamed", chains: [dna], screening: { reference: "ref-2" } });

	allow = true;
	store.update(id, { screening: undefined });
	expect((await call("PATCH", `/api/jobs/${id}`, { name: "legacy" })).body.screening).toMatchObject({ reference: "ref-4" });

	allow = false;
	await call("POST", `/api/jobs/${running}/cancel`);
	expect(await call("PATCH", `/api/jobs/${running}`, {})).toEqual({ status: 403, body: { error: "Sequence of concern." } });
	expect(store.get(running)?.status).toBe("cancelled");
	allow = true;
	const requeued = await call("PATCH", `/api/jobs/${running}`, {});
	expect(requeued.status).toBe(200);
	expect(requeued.body.screening).toMatchObject({ reference: "ref-6" });

	await queue.close();
});

test("a retry cannot apply an outdated screening decision to changed inputs", async () => {
	const started = Promise.withResolvers<void>();
	const resume = Promise.withResolvers<void>();
	const { store, queue, call } = screenedHandler({ provider: {
		name: "example",
		screen: async () => {
			started.resolve();
			await resume.promise;
			return { allowed: true, provider: "example" };
		},
	} });
	const job = store.create("original", [dna]);
	store.update(job.id, { status: "failed" });
	const pending = call("POST", `/api/jobs/${job.id}/retry`);
	await started.promise;
	store.update(job.id, { chains: [protein] });
	resume.resolve();
	expect((await pending).status).toBe(409);
	expect(store.get(job.id)).toMatchObject({ status: "failed", chains: [protein] });
	expect(store.get(job.id)?.screening).toBeUndefined();
	await queue.close();
});

test("the prediction switch blocks direct submissions, edits and retries but permits reads and cancellation", async () => {
	const { store, queue } = setup();
	const job = store.create("waiting", [protein], { status: "screening" });
	const handle = createHandler({
		store, queue, token: TOKEN, origins: [ORIGIN], version: "test",
		screening: { provider: testProvider, background: true },
		checkPredictions: async () => false,
	});
	const call = (method: string, suffix: string) => handle(new Request("http://localhost/api/jobs" + suffix, {
		method, headers: { Authorization: "Bearer " + TOKEN, Origin: ORIGIN },
	}));
	const path = "/" + job.id;
	expect((await call("POST", "")).status).toBe(503);
	expect((await call("PATCH", path)).status).toBe(503);
	expect((await call("GET", path)).status).toBe(200);
	expect((await call("POST", path + "/cancel")).status).toBe(200);
	expect((await call("POST", path + "/retry")).status).toBe(503);
	expect(store.get(job.id)?.status).toBe("cancelled");
});
