import { testClearance, testProvider } from "./screening-fixture";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobChain } from "../../utils/fold-server-api";
import { collectBoltzOutputs, parseBoltzProgress } from "./boltz";
import { resolveToken } from "./config";
import { signTicket } from "../../utils/server-ticket";
import { createHandler } from "./http";
import { JobQueue } from "./queue";
import { JobStore } from "./store";

const TOKEN = "admin-secret-token";
const ALICE_TOKEN = "alice-user-token";
const ORIGIN = "http://localhost:3000";
const protein: JobChain = { id: "A", type: "protein", sequence: "MGREEPLNHV" };

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-sci-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

test("resolveToken distinguishes admin and multi-user tokens", () => {
	const users = { alice: ALICE_TOKEN };
	expect(resolveToken(TOKEN, TOKEN, users)).toEqual({ ok: true, user: "admin", role: "admin" });
	expect(resolveToken(ALICE_TOKEN, TOKEN, users)).toEqual({ ok: true, user: "alice", role: "user", owner: "alice" });
	expect(resolveToken("wrong", TOKEN, users)).toEqual({ ok: false });
	expect(resolveToken("", TOKEN, users)).toEqual({ ok: false });
});

test("resolveToken accepts tickets signed with the admin token until they expire", () => {
	const now = Date.UTC(2026, 11, 1);
	const exp = now / 1000 + 60;
	const member = signTicket(TOKEN, { sub: "user_1", name: "Ada", org: "org_1", role: "user", exp });
	expect(resolveToken(member, TOKEN, undefined, now)).toMatchObject({ ok: true, role: "user", user: "Ada", owner: "user_1" });
	const admin = signTicket(TOKEN, { sub: "user_2", name: "Grace", org: "org_1", role: "admin", exp });
	expect(resolveToken(admin, TOKEN, undefined, now)).toMatchObject({ ok: true, role: "admin", user: "Grace", owner: "user_2" });
	expect(resolveToken(member, TOKEN, undefined, now + 61_000)).toEqual({ ok: false });
	expect(resolveToken(member, "another-token-0123456789", undefined, now)).toEqual({ ok: false });
});

test("parseBoltzProgress extracts pipeline stages and percent", () => {
	expect(parseBoltzProgress("Generating MSAs for 2 chains")).toMatchObject({ stage: "msa" });
	expect(parseBoltzProgress("Predicting 65%|######|")).toMatchObject({ stage: "predicting", percent: 65 });
	expect(parseBoltzProgress("Writing outputs to disk")).toMatchObject({ stage: "writing" });
});

test("collectBoltzOutputs gathers multi-model CIFs, confidence JSON, and affinity JSON", () => {
	const predDir = join(dir, "boltz_results_job1", "predictions", "job1");
	mkdirSync(predDir, { recursive: true });
	writeFileSync(join(predDir, "job1_model_0.cif"), "data_m0\n");
	writeFileSync(join(predDir, "job1_model_1.cif"), "data_m1\n");
	writeFileSync(
		join(predDir, "confidence_job1_model_0.json"),
		JSON.stringify({ confidence_score: 0.91, ptm: 0.92, iptm: 0.88, complex_plddt: 0.89 }),
	);
	writeFileSync(
		join(predDir, "affinity_job1.json"),
		JSON.stringify({ affinity_pred_value: -1.8, affinity_probability_binary: 0.95 }),
	);

	const models = collectBoltzOutputs(dir);
	expect(models).toHaveLength(2);
	expect(models[0].index).toBe(0);
	expect(models[0].text).toBe("data_m0\n");
	expect(models[0].confidence?.ptm).toBe(0.92);
	expect(models[0].confidence?.complexPlddt).toBeCloseTo(89, 1);
	expect(models[0].confidence?.affinity).toEqual({ predValue: -1.8, probabilityBinary: 0.95 });
	expect(models[1].index).toBe(1);
});

test("JobQueue runs jobs concurrently across multiple GPU worker slots", async () => {
	const store = new JobStore(dir);
	const seenGpus: (string | undefined)[] = [];
	const gates: (() => void)[] = [];

	const queue = new JobQueue(
		store,
		async (id, _chains, _signal, ctx) => {
			seenGpus.push(ctx?.gpuDevice);
			await new Promise<void>((resolve) => gates.push(resolve));
			return {
				text: `data_${id}`,
				models: [{ index: 0, text: `data_${id}`, format: "cif", confidence: { ptm: 0.9 } }],
			};
		},
		() => {},
		{ requiredProvider: testProvider.name, workers: ["0", "1"] },
	);

	const j1 = store.create("job-1", [protein], testClearance);
	const j2 = store.create("job-2", [protein], testClearance);
	queue.wake();

	for (let i = 0; i < 50 && gates.length < 2; i++) await Bun.sleep(10);
	expect(queue.runningIds()).toHaveLength(2);
	expect(seenGpus.sort()).toEqual(["0", "1"]);

	for (const release of gates) release();
	await queue.finishCurrent();

	expect(store.get(j1.id)?.status).toBe("done");
	expect(store.get(j2.id)?.status).toBe("done");
	expect(store.get(j1.id)?.summary?.ptm).toBe(0.9);
});

test("HTTP API supports multi-user owner tagging, cancel, retry, and ZIP archive download", async () => {
	const store = new JobStore(dir);
	let releaseRun: (() => void) | undefined;
	const queue = new JobQueue(
		store,
		async (id, _chains, signal) => {
			if (id === store.list()[0]?.id) {
				await new Promise<void>((resolve, reject) => {
					releaseRun = resolve;
					signal.addEventListener("abort", () => reject(new Error("aborted")));
				});
			}
			return {
				text: "data_done",
				models: [{ index: 0, text: "data_done", format: "cif", confidence: { ptm: 0.88, complexPlddt: 91 } }],
				yaml: "version: 1\nsequences: []\n",
			};
		},
		() => {},
		{ requiredProvider: testProvider.name, workers: ["0"] },
	);

	const handle = createHandler({ screening: { provider: testProvider },
		store,
		queue,
		token: TOKEN,
		users: { alice: ALICE_TOKEN },
		origins: [ORIGIN],
		version: "1.0.0",
		gpus: ["0"],
		msaMode: "local",
	});

	// Info reports user, workers, gpus, msaMode
	const infoRes = await handle(
		new Request("http://localhost:8765/api/info", {
			headers: { Authorization: `Bearer ${ALICE_TOKEN}`, Origin: ORIGIN },
		}),
	);
	expect(infoRes.status).toBe(200);
	expect(await infoRes.json()).toMatchObject({ workers: 1, gpus: ["0"], msaMode: "local", user: "alice" });

	// Create job as alice -> owner is tagged
	const createRes = await handle(
		new Request("http://localhost:8765/api/jobs", {
			method: "POST",
			headers: { Authorization: `Bearer ${ALICE_TOKEN}`, Origin: ORIGIN },
			body: JSON.stringify({ name: "alice-run", chains: [protein] }),
		}),
	);
	expect(createRes.status).toBe(201);
	const created = (await createRes.json()) as { id: string; owner?: string };
	expect(created.owner).toBe("alice");

	// Wait for running, then cancel
	for (let i = 0; i < 50 && !queue.isRunning(created.id); i++) await Bun.sleep(10);
	const cancelRes = await handle(
		new Request(`http://localhost:8765/api/jobs/${created.id}/cancel`, {
			method: "POST",
			headers: { Authorization: `Bearer ${ALICE_TOKEN}`, Origin: ORIGIN },
		}),
	);
	expect(cancelRes.status).toBe(200);
	expect(store.get(created.id)?.status).toBe("cancelled");

	// Retry puts it back into queued -> completes -> archive endpoint returns a valid ZIP
	const retryRes = await handle(
		new Request(`http://localhost:8765/api/jobs/${created.id}/retry`, {
			method: "POST",
			headers: { Authorization: `Bearer ${ALICE_TOKEN}`, Origin: ORIGIN },
		}),
	);
	expect(retryRes.status).toBe(200);
	for (let i = 0; i < 50 && !releaseRun; i++) await Bun.sleep(10);
	releaseRun?.();
	for (let i = 0; i < 50 && store.get(created.id)?.status !== "done"; i++) await Bun.sleep(10);

	const archiveRes = await handle(
		new Request(`http://localhost:8765/api/jobs/${created.id}/archive`, {
			headers: { Authorization: `Bearer ${ALICE_TOKEN}`, Origin: ORIGIN },
		}),
	);
	expect(archiveRes.status).toBe(200);
	expect(archiveRes.headers.get("content-type")).toBe("application/zip");
	const bytes = new Uint8Array(await archiveRes.arrayBuffer());
	expect(bytes[0]).toBe(0x50);
	expect(bytes[1]).toBe(0x4b);

	await queue.close();
});
