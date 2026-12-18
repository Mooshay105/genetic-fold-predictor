import { afterAll, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JobChain } from "../../utils/fold-server-api";
import type { ScreeningDecision, ScreeningPolicy, ScreeningRequest } from "../../utils/biosecurity";
import { AuditLog } from "./audit";
import { createHandler } from "./http";
import { JobQueue } from "./queue";
import { ScreeningWorker } from "./screening-worker";
import { JobStore } from "./store";

const root = mkdtempSync(join(tmpdir(), "screening-worker-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const protein: JobChain = { id: "A", type: "protein", sequence: "MGREEPLNHV" };
const TOKEN = "worker-test-token";
const ORIGIN = "https://protein-fold-predictor.malcolmjh.com";

/** A provider whose answers the test releases one at a time. */
function gatedProvider() {
	const pending: { request: ScreeningRequest; resolve: (decision: ScreeningDecision) => void }[] = [];
	const waiters: { count: number; resolve: () => void }[] = [];
	const policy: ScreeningPolicy = {
		background: true,
		provider: {
			name: "slow",
			screen: (request) =>
				new Promise((resolve) => {
					pending.push({ request, resolve });
					for (let i = waiters.length - 1; i >= 0; i--) {
						if (pending.length >= waiters[i].count) {
							waiters.splice(i, 1)[0].resolve();
						}
					}
				}),
		},
	};
	const waitFor = (count: number) =>
		pending.length >= count ? Promise.resolve() : new Promise<void>((resolve) => waiters.push({ count, resolve }));
	return { policy, pending, waitFor };
}

function flush() {
	return new Promise<void>((resolve) => setTimeout(resolve, 0));
}

function setup() {
	const dir = mkdtempSync(join(root, "s-"));
	const store = new JobStore(dir);
	const audit = new AuditLog(dir);
	const { policy, pending, waitFor } = gatedProvider();
	let cleared = 0;
	const worker = new ScreeningWorker(store, policy, { audit, onCleared: () => cleared++ });
	return { dir, store, worker, pending, waitFor, cleared: () => cleared };
}

test("clears a screening job into the queue with its provider record", async () => {
	const { store, worker, pending, waitFor, cleared } = setup();
	const job = store.create("x", [protein], { status: "screening", owner: "user_1", ownerScope: "local" });
	worker.wake();
	await waitFor(1);
	expect(pending[0].request).toEqual({ kind: "fold", sequences: [{ id: "A", type: "protein", sequence: protein.sequence }], requester: "user_1" });
	pending[0].resolve({ allowed: true, provider: "slow", reference: "r1", note: "Short chain skipped." });
	await flush();
	expect(store.get(job.id)).toMatchObject({ status: "queued", screening: { provider: "slow", reference: "r1", note: "Short chain skipped." } });
	expect(cleared()).toBe(1);
	expect(worker.isBusy()).toBe(false);
});

test("refusals and outages fail the job and log metadata only", async () => {
	const { dir, store, worker, pending, waitFor } = setup();
	const refused = store.create("secret-name", [protein], { status: "screening", owner: "user_1", ownerScope: "clerk:org_1" });
	const down = store.create("y", [protein], { status: "screening" });
	worker.wake();
	await waitFor(1);
	pending[0].resolve({ allowed: false, reason: "Refused.", provider: "slow" });
	await waitFor(2);
	pending[1].resolve({ allowed: false, reason: "private diagnostic", provider: "slow", unavailable: true });
	await flush();
	expect(store.get(refused.id)).toMatchObject({ status: "failed", error: "Refused." });
	expect(store.get(down.id)?.status).toBe("failed");
	expect(store.get(down.id)?.error).not.toContain("private diagnostic");
	const log = readFileSync(join(dir, "audit.jsonl"), "utf8");
	expect(log).toContain('"outcome":"refused"');
	expect(log).toContain('"outcome":"unavailable"');
	expect(log).toContain('"scope":"clerk:org_1"');
	expect(log).not.toContain("secret-name");
	expect(log).not.toContain(protein.sequence);
});

test("screens again when the sequences change, and drops cancelled jobs", async () => {
	const { store, worker, pending, waitFor, cleared } = setup();
	const job = store.create("x", [protein], { status: "screening" });
	worker.wake();
	await waitFor(1);
	store.update(job.id, { chains: [{ ...protein, sequence: "MKVLA" }] });
	pending[0].resolve({ allowed: true, provider: "slow" });
	await waitFor(2);
	expect(store.get(job.id)?.status).toBe("screening");
	expect(pending[1].request.sequences[0].sequence).toBe("MKVLA");
	store.update(job.id, { status: "cancelled" });
	pending[1].resolve({ allowed: true, provider: "slow" });
	await flush();
	expect(store.get(job.id)?.status).toBe("cancelled");
	expect(cleared()).toBe(0);
});

test("a closed worker picks up nothing new", async () => {
	const { store, worker, pending } = setup();
	worker.close();
	store.create("x", [protein], { status: "screening" });
	worker.wake();
	await flush();
	expect(pending).toHaveLength(0);
});

test("background servers accept jobs into screening, and edits and retries return there", async () => {
	const dir = mkdtempSync(join(root, "h-"));
	const store = new JobStore(dir);
	const { policy, pending } = gatedProvider();
	const queue = new JobQueue(store, (_id, _chains, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(new Error("aborted")))), undefined, { requiredProvider: "slow" });
	const woken: string[] = [];
	const handle = createHandler({ screening: policy, screener: { wake: () => woken.push("wake") }, store, queue, token: TOKEN, origins: [ORIGIN], version: "0.0.0" });
	const call = async (method: string, path: string, body?: unknown) => {
		const response = await handle(new Request(`http://localhost:8765${path}`, {
			method, headers: { Authorization: `Bearer ${TOKEN}`, Origin: ORIGIN }, body: body === undefined ? undefined : JSON.stringify(body),
		}));
		return { status: response.status, body: await response.json() };
	};
	const created = await call("POST", "/api/jobs", { name: "x", chains: [protein] });
	expect(created.status).toBe(201);
	expect(created.body.status).toBe("screening");
	expect(created.body.screening).toBeUndefined();
	expect(pending).toHaveLength(0);
	expect(woken).toHaveLength(1);
	const path = "/api/jobs/" + created.body.id;
	expect((await call("PATCH", path, { name: "renamed" })).body.status).toBe("screening");
	store.update(created.body.id, { status: "queued", screening: { provider: "slow", at: new Date().toISOString() } });
	const edited = await call("PATCH", path, { chains: [{ ...protein, sequence: "MKVLA" }] });
	expect(edited.body).toMatchObject({ status: "screening" });
	expect(edited.body.screening).toBeUndefined();
	store.update(created.body.id, { status: "failed" });
	expect((await call("POST", path + "/retry")).body.status).toBe("screening");
	expect((await call("POST", path + "/retry")).body.status).toBe("screening");
	expect((await call("POST", path + "/cancel")).body.status).toBe("cancelled");
	expect(pending).toHaveLength(0);
	await queue.close();
});

test("a model edit during screening discards the earlier decision", async () => {
	const { store, worker, pending, waitFor, cleared } = setup();
	const job = store.create("x", [protein], { status: "screening" });
	worker.wake();
	await waitFor(1);
	store.update(job.id, { model: "boltz1" });
	pending[0].resolve({ allowed: true, provider: "slow" });
	await waitFor(2);
	expect(cleared()).toBe(0);
	pending[1].resolve({ allowed: false, reason: "refused" });
	await flush();
	expect(store.get(job.id)?.status).toBe("failed");
});

test("a job arriving immediately after an empty wake is picked up", async () => {
	const { store, worker, pending } = setup();
	worker.wake();
	store.create("waiting", [protein], { status: "screening" });
	worker.wake();
	await flush();
	expect(pending).toHaveLength(1);
	pending[0].resolve({ allowed: false, reason: "refused" });
	await flush();
});

test("a failed save leaves the job uncleared and the worker able to recover", async () => {
	const { store, worker, pending, waitFor, cleared } = setup();
	const job = store.create("waiting", [protein], { status: "screening" });
	const update = store.update;
	store.update = () => { throw new Error("disk full"); };
	worker.wake();
	await waitFor(1);
	pending[0].resolve({ allowed: true, provider: "slow" });
	await flush();
	expect(worker.isBusy()).toBe(false);
	expect(store.get(job.id)?.status).toBe("screening");
	expect(cleared()).toBe(0);
	store.update = update;
	worker.wake();
	await waitFor(2);
	pending[1].resolve({ allowed: false, reason: "refused" });
	await flush();
	expect(store.get(job.id)?.status).toBe("failed");
	worker.close();
});
