import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobChain } from "../../utils/fold-server-api";
import { JobStore } from "./store";

const chains: JobChain[] = [{ id: "A", type: "protein", sequence: "MGREE" }];

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-store-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

test("starts empty when jobs.json is missing or corrupt", () => {
	expect(new JobStore(dir).list()).toEqual([]);
	writeFileSync(join(dir, "jobs.json"), "[{ broken");
	expect(new JobStore(dir).list()).toEqual([]);
});

test("creates queued jobs with unique IDs and saves them to disk", () => {
	const store = new JobStore(dir);
	const a = store.create("a", chains);
	const b = store.create("b", chains);
	expect(a.id).toMatch(/^[0-9a-f]{12}$/);
	expect(a.id).not.toBe(b.id);
	expect(a).toMatchObject({ name: "a", status: "queued", position: 0, chains });
	const saved = JSON.parse(readFileSync(join(dir, "jobs.json"), "utf8"));
	expect(saved.map((job: { name: string }) => job.name).sort()).toEqual(["a", "b"]);
	expect(saved[0].position).toBeUndefined();
	expect(existsSync(join(dir, "jobs.json.tmp"))).toBe(false);
});

test("counts queue positions behind the running job, oldest first", async () => {
	const store = new JobStore(dir);
	const first = store.create("first", chains);
	await Bun.sleep(2);
	const second = store.create("second", chains);
	await Bun.sleep(2);
	const third = store.create("third", chains);
	expect(store.get(third.id)?.position).toBe(2);
	store.update(first.id, { status: "running" });
	expect(store.get(second.id)?.position).toBe(1);
	expect(store.get(third.id)?.position).toBe(2);
	expect(store.get(first.id)?.position).toBeUndefined();
	expect(store.nextQueued()?.id).toBe(second.id);
	expect(store.counts()).toEqual({ queued: 2, running: 1 });
	expect(store.list().map((job) => job.name)).toEqual(["third", "second", "first"]);
});

test("updates drop fields set to undefined and refresh updatedAt", async () => {
	const store = new JobStore(dir);
	const job = store.create("j", chains);
	store.update(job.id, { status: "failed", error: "boom", finishedAt: "2026-11-29T00:00:00.000Z" });
	await Bun.sleep(2);
	const retried = store.update(job.id, { status: "queued", error: undefined, finishedAt: undefined });
	expect(retried).not.toHaveProperty("error");
	expect(retried).not.toHaveProperty("finishedAt");
	expect(retried?.updatedAt > job.updatedAt).toBe(true);
	expect(store.update("missing", { name: "x" })).toBeUndefined();
});

test("keeps results in their own files and deletes them with the job", () => {
	const store = new JobStore(dir);
	const job = store.create("j", chains);
	expect(store.readResult(job.id)).toBeUndefined();
	store.writeResult(job.id, "data_j");
	expect(store.readResult(job.id)).toBe("data_j");
	expect(new JobStore(dir).readResult(job.id)).toBe("data_j");
	expect(store.delete(job.id)).toBe(true);
	expect(store.readResult(job.id)).toBeUndefined();
	expect(store.delete(job.id)).toBe(false);
	expect(new JobStore(dir).get(job.id)).toBeUndefined();
});
