import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobChain } from "../../utils/fold-server-api";
import { Runner } from "./boltz";
import { JobQueue } from "./queue";
import { JobStore } from "./store";

const chains: JobChain[] = [{ id: "A", type: "protein", sequence: "MGREE" }];

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-queue-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

type Pending = { id: string; resolve: (text: string) => void; reject: (error: Error) => void; signal: AbortSignal };

function setup() {
	const pending: Pending[] = [];
	const logs: string[] = [];
	const runner: Runner = (id, _chains, signal) =>
		new Promise((resolve, reject) => {
			pending.push({ id, resolve, reject, signal });
			signal.addEventListener("abort", () => reject(new Error("aborted")));
		});
	const store = new JobStore(dir);
	const queue = new JobQueue(store, runner, (message) => logs.push(message));
	return { store, queue, pending, logs };
}

test("runs one job at a time and moves on when it finishes", async () => {
	const { store, queue, pending, logs } = setup();
	const a = store.create("a", chains);
	const b = store.create("b", chains);
	queue.wake();
	queue.wake();
	expect(pending.map((run) => run.id)).toEqual([a.id]);
	expect(queue.runningId()).toBe(a.id);
	expect(store.get(a.id)?.startedAt).toBeDefined();

	pending[0].resolve("data_a");
	await queue.idle();
	expect(store.get(a.id)?.status).toBe("done");
	expect(store.readResult(a.id)).toBe("data_a");
	expect(pending.map((run) => run.id)).toEqual([a.id, b.id]);
	expect(logs).toContain(`job ${a.id} done`);
});

test("records why a job failed", async () => {
	const { store, queue, pending, logs } = setup();
	const job = store.create("a", chains);
	queue.wake();
	pending[0].reject(new Error("Boltz exited with code 1."));
	await queue.idle();
	expect(store.get(job.id)).toMatchObject({ status: "failed", error: "Boltz exited with code 1." });
	expect(store.get(job.id)?.finishedAt).toBeDefined();
	expect(logs.at(-1)).toContain("failed: Boltz exited with code 1.");
});

test("stopping only affects the running job and leaves its status to the caller", async () => {
	const { store, queue, pending } = setup();
	const a = store.create("a", chains);
	const b = store.create("b", chains);
	queue.wake();
	await queue.stop(b.id);
	expect(pending[0].signal.aborted).toBe(false);
	await queue.stop(a.id);
	expect(pending[0].signal.aborted).toBe(true);
	expect(store.get(a.id)?.status).toBe("running");
	expect(store.get(a.id)?.error).toBeUndefined();
	expect(queue.runningId()).toBe(b.id);
});

test("closing puts the running job back in the queue and starts nothing new", async () => {
	const { store, queue, pending } = setup();
	const a = store.create("a", chains);
	store.create("b", chains);
	queue.wake();
	await queue.close();
	expect(pending[0].signal.aborted).toBe(true);
	expect(store.get(a.id)).toMatchObject({ status: "queued" });
	expect(store.get(a.id)?.startedAt).toBeUndefined();
	expect(pending).toHaveLength(1);
	queue.wake();
	expect(pending).toHaveLength(1);
	await queue.close();
});

test("does nothing when the queue is empty", async () => {
	const { queue, pending } = setup();
	queue.wake();
	expect(pending).toHaveLength(0);
	expect(queue.runningId()).toBeUndefined();
	await queue.idle();
	await queue.close();
});

test("finishing the current job lets it complete and starts nothing after it", async () => {
	const { store, queue, pending } = setup();
	const a = store.create("a", chains);
	const b = store.create("b", chains);
	queue.wake();
	let finished = false;
	const draining = queue.finishCurrent().then(() => {
		finished = true;
	});
	await Bun.sleep(5);
	expect(finished).toBe(false);
	expect(pending[0].signal.aborted).toBe(false);
	const c = store.create("c", chains);
	queue.wake();
	expect(pending).toHaveLength(1);

	pending[0].resolve("data_a");
	await draining;
	expect(store.get(a.id)?.status).toBe("done");
	expect(store.get(b.id)?.status).toBe("queued");
	expect(store.get(c.id)?.status).toBe("queued");
	expect(pending).toHaveLength(1);
	expect(queue.runningId()).toBeUndefined();
	await queue.close();
	expect(store.get(b.id)?.status).toBe("queued");
});

test("finishing with nothing running resolves at once", async () => {
	const { store, queue, pending } = setup();
	store.create("a", chains);
	await queue.finishCurrent();
	queue.wake();
	expect(pending).toHaveLength(0);
});
