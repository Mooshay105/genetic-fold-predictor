import { testClearance, testProvider } from "./screening-fixture";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobChain } from "../../utils/fold-server-api";
import { BoltzRunResult, Runner } from "./boltz";
import { JobQueue, type JobQueueOptions, UNSCREENED_JOB } from "./queue";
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
	const queue = new JobQueue(store, runner, (message) => logs.push(message), { requiredProvider: testProvider.name });
	return { store, queue, pending, logs };
}

test("runs one job at a time and moves on when it finishes", async () => {
	const { store, queue, pending, logs } = setup();
	const a = store.create("a", chains, testClearance);
	const b = store.create("b", chains, testClearance);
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
	const job = store.create("a", chains, testClearance);
	queue.wake();
	pending[0].reject(new Error("Boltz exited with code 1. MKTAYIAK not found"));
	await queue.idle();
	expect(store.get(job.id)).toMatchObject({ status: "failed", error: "Boltz exited with code 1. MKTAYIAK not found" });
	expect(store.get(job.id)?.finishedAt).toBeDefined();
	expect(logs.at(-1)).toBe(`job ${job.id} failed`);
	expect(logs.join("\n")).not.toContain("MKTAYIAK");
});

test("stopping only affects the running job and leaves its status to the caller", async () => {
	const { store, queue, pending } = setup();
	const a = store.create("a", chains, testClearance);
	const b = store.create("b", chains, testClearance);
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
	const a = store.create("a", chains, testClearance);
	store.create("b", chains, testClearance);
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
	const a = store.create("a", chains, testClearance);
	const b = store.create("b", chains, testClearance);
	queue.wake();
	let finished = false;
	const draining = queue.finishCurrent().then(() => {
		finished = true;
	});
	await Bun.sleep(5);
	expect(finished).toBe(false);
	expect(pending[0].signal.aborted).toBe(false);
	const c = store.create("c", chains, testClearance);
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
	store.create("a", chains, testClearance);
	await queue.finishCurrent();
	queue.wake();
	expect(pending).toHaveLength(0);
});

test("marks the job failed and continues when writing the result throws", async () => {
	const { store, queue, pending, logs } = setup();
	const a = store.create("a", chains, testClearance);
	const b = store.create("b", chains, testClearance);
	let failFirst = true;
	const realWrite = store.writeResult.bind(store);
	store.writeResult = (id, text) => {
		if (failFirst) {
			failFirst = false;
			throw new Error("disk full");
		}
		realWrite(id, text);
	};
	queue.wake();
	pending[0].resolve("data_a");
	await Bun.sleep(10);
	expect(store.get(a.id)).toMatchObject({ status: "failed", error: "disk full" });
	expect(logs.some((line) => line.endsWith(" failed"))).toBe(true);
	expect(queue.runningId()).toBe(b.id);
	pending[1].resolve("data_b");
	await queue.idle();
	expect(store.get(b.id)?.status).toBe("done");
});

test("marks the job failed when updating to done throws and avoids unhandled rejections", async () => {
	const { store, queue, pending, logs } = setup();
	const a = store.create("a", chains, testClearance);
	const realUpdate = store.update.bind(store);
	store.update = (id, patch) => {
		if (patch.status === "done") throw new Error("cannot save done");
		return realUpdate(id, patch);
	};
	queue.wake();
	pending[0].resolve("data_a");
	await queue.idle();
	expect(store.get(a.id)).toMatchObject({ status: "failed", error: "cannot save done" });
	expect(logs.some((line) => line.endsWith(" failed"))).toBe(true);

	const b = store.create("b", chains, testClearance);
	store.update = (id, patch) => {
		if (patch.status === "done" || patch.status === "failed") throw new Error("readonly disk");
		return realUpdate(id, patch);
	};
	queue.wake();
	pending[1].resolve("data_b");
	await queue.idle();
	expect(logs.some((line) => line.includes(`job ${b.id} failed to save error`))).toBe(true);
});

test("closing does not reset a job that has already finished or been deleted", async () => {
	const { store, queue, pending } = setup();
	const a = store.create("a", chains, testClearance);
	queue.wake();
	pending[0].resolve("data_a");
	await Promise.resolve();
	expect(queue.runningId()).toBe(a.id);
	expect(store.get(a.id)?.status).toBe("done");
	await queue.close();
	expect(store.get(a.id)?.status).toBe("done");
});

test("skips writing a result when the running job was deleted before finishing", async () => {
	const { store, queue, pending, logs } = setup();
	const a = store.create("a", chains, testClearance);
	const b = store.create("b", chains, testClearance);
	queue.wake();
	expect(queue.runningId()).toBe(a.id);

	store.delete(a.id);
	pending[0].resolve("orphan_cif");
	await Bun.sleep(10);

	expect(store.get(a.id)).toBeUndefined();
	expect(store.readResult(a.id)).toBeUndefined();
	expect(existsSync(join(dir, "results", `${a.id}.cif`))).toBe(false);
	expect(logs).not.toContain(`job ${a.id} done`);
	expect(queue.runningId()).toBe(b.id);
	pending[1].resolve("data_b");
	await queue.idle();
	expect(store.get(b.id)?.status).toBe("done");
});

test("logs and stays idle when store.update throws in wake, including from done.finally", async () => {
	const { store, queue, pending, logs } = setup();
	const a = store.create("a", chains, testClearance);
	const b = store.create("b", chains, testClearance);
	const realUpdate = store.update.bind(store);
	let failStart = true;
	store.update = (id, patch) => {
		if (patch.status === "running" && failStart) throw new Error("disk full");
		return realUpdate(id, patch);
	};

	queue.wake();
	expect(pending).toHaveLength(0);
	expect(queue.runningId()).toBeUndefined();
	expect(logs.some((line) => line.includes(`job ${a.id} failed to start`))).toBe(true);

	failStart = false;
	queue.wake();
	expect(pending).toHaveLength(1);
	expect(queue.runningId()).toBe(a.id);

	store.update = (id, patch) => {
		if (id === b.id && patch.status === "running") throw new Error("no space left");
		return realUpdate(id, patch);
	};
	pending[0].resolve("data_a");
	await Bun.sleep(10);

	expect(store.get(a.id)?.status).toBe("done");
	expect(pending).toHaveLength(1);
	expect(queue.runningId()).toBeUndefined();
	expect(logs.some((line) => line.includes(`job ${b.id} failed to start`))).toBe(true);
});

test("leaves a job queued and tries again later when saving its running status fails", async () => {
	const store = new JobStore(mkdtempSync(join(tmpdir(), "fold-queue-")));
	const pending: unknown[] = [];
	const runner: Runner = () => new Promise((resolve) => pending.push(resolve));
	const queue = new JobQueue(store, runner, () => {}, { requiredProvider: testProvider.name, retryMs: 5 });
	const a = store.create("a", chains, testClearance);
	const saving = store as unknown as { save: () => void };
	const realSave = saving.save.bind(store);
	saving.save = () => {
		throw new Error("disk full");
	};

	queue.wake();
	expect(store.get(a.id)?.status).toBe("queued");
	expect(queue.runningId()).toBeUndefined();

	saving.save = realSave;
	await Bun.sleep(20);
	expect(queue.runningId()).toBe(a.id);
	expect(pending).toHaveLength(1);
});

test("timeouts abort the runner, mark failure and release the worker", async () => {
	const store = new JobStore(dir);
	const first = store.create("slow", chains, testClearance);
	const second = store.create("next", chains, testClearance);
	const queue = new JobQueue(store, async (id, _chains, signal) => {
		if (id === second.id) return "done";
		return new Promise<string>((resolve) => signal.addEventListener("abort", () => resolve("late")));
	}, undefined, { requiredProvider: testProvider.name, maxJobMinutes: 0.0002 });
	queue.wake();
	await queue.idle();
	await queue.idle();
	expect(store.get(first.id)).toMatchObject({ status: "failed", error: expect.stringContaining("time limit") });
	expect(store.readResult(first.id)).toBeUndefined();
	expect(store.get(second.id)?.status).toBe("done");
});

test("legacy AlphaFold 3 jobs without matching approval never reach the runner", async () => {
	const { store, queue, pending } = setup();
	const job = store.create("legacy", chains, { model: "alphafold3", ownerScope: "clerk:org_1" });
	queue.wake();
	await queue.idle();
	expect(store.get(job.id)).toMatchObject({ status: "failed", error: expect.stringContaining("non-commercial") });
	expect(pending).toHaveLength(0);
});

test("records server version, engine package and weight pins in provenance, and leaves them out when unknown", async () => {
	const run = async (options: JobQueueOptions, result: Partial<BoltzRunResult>) => {
		const store = new JobStore(mkdtempSync(join(dir, "store-")));
		const runner: Runner = async () => ({ text: "data_a", models: [{ index: 0, text: "data_a", format: "cif" }], ...result });
		const queue = new JobQueue(store, runner, () => {}, { ...options, requiredProvider: testProvider.name });
		const job = store.create("a", chains, testClearance);
		queue.wake();
		await queue.idle();
		return store.readBundle(job.id)?.provenance;
	};
	const pinned = await run(
		{ serverVersion: "0.9.0", enginePackages: { boltz2: "boltz==2.2.1" } },
		{ modelRevision: "boltz-community/boltz-2@abc", weightsSha256: { "boltz2_conf.ckpt": "f00" } },
	);
	expect(pinned).toMatchObject({
		serverVersion: "0.9.0",
		enginePackage: "boltz==2.2.1",
		modelRevision: "boltz-community/boltz-2@abc",
		weightsSha256: { "boltz2_conf.ckpt": "f00" },
	});
	const bare = await run({}, {});
	expect(bare).toBeDefined();
	for (const key of ["serverVersion", "enginePackage", "modelRevision", "weightsSha256"]) expect(bare).not.toHaveProperty(key);
});

test("dispatch requires a real provider even for previously cleared jobs", async () => {
	for (const options of [undefined, 5, {}, { requiredProvider: "unscreened" }]) {
		const store = new JobStore(mkdtempSync(join(dir, "store-")));
		const queue = new JobQueue(store, async () => { throw new Error("unexpected execution"); }, undefined, options);
		const job = store.create("old", chains, testClearance);
		const skipped = store.create("skipped", chains, { screening: { provider: "unscreened", at: new Date().toISOString() } });
		queue.wake();
		await queue.idle();
		for (const item of [job, skipped]) expect(store.get(item.id)).toMatchObject({ status: "failed", error: UNSCREENED_JOB });
		await queue.close();
	}
});

test("fails queued jobs without a screening record when screening is required", async () => {
	const store = new JobStore(mkdtempSync(join(dir, "store-")));
	const seen: string[] = [];
	const queue = new JobQueue(store, async (id) => {
		seen.push(id);
		return "data_a";
	}, () => {}, { requiredProvider: "test" });
	const legacy = store.create("legacy", chains);
	const skipped = store.create("skipped", chains, { screening: { provider: "unscreened", at: new Date().toISOString() } });
	const invalid = store.create("invalid", chains, { screening: { provider: "test", at: "invalid" } });
	const screened = store.create("new", chains, { screening: { provider: "test", at: new Date().toISOString() } });
	queue.wake();
	await queue.idle();
	await queue.idle();
	for (const job of [legacy, skipped, invalid]) expect(store.get(job.id)).toMatchObject({ status: "failed", error: UNSCREENED_JOB });
	expect(store.get(screened.id)?.status).toBe("done");
	expect(seen).toEqual([screened.id]);
});
