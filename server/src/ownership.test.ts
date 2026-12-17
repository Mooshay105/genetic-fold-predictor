import { testProvider } from "./screening-fixture";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Job } from "../../utils/fold-server-api";
import { signTicket, TicketClaims } from "../../utils/server-ticket";
import { createHandler } from "./http";
import { JobQueue } from "./queue";
import { JobStore } from "./store";

const admin = "test-admin-credential";
const local = "test-local-credential";
const otherLocal = "test-other-local-credential";
const input = { name: "private", chains: [{ id: "A", type: "protein", sequence: "MGREE" }] };
let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-ownership-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

async function setup() {
	const store = new JobStore(dir);
	const queue = new JobQueue(store, async () => { throw new Error("unexpected execution"); }, undefined, { requiredProvider: testProvider.name });
	await queue.finishCurrent();
	const handle = createHandler({ screening: { provider: testProvider },
		store, queue, token: admin, users: { user_1: local, other: otherLocal }, origins: [], version: "test",
	});
	const call = (token: string, method: string, path: string, body?: unknown) => handle(new Request("http://localhost/api/" + path, {
		method,
		headers: { Authorization: "Bearer " + token },
		body: body === undefined ? undefined : JSON.stringify(body),
	}));
	const { instanceId } = await (await call(admin, "GET", "info")).json();
	const ticket = (extra: Partial<TicketClaims> = {}) => signTicket(admin, {
		sub: "user_1", org: "org_1", name: "Same Name", role: "user", exp: Math.floor(Date.now() / 1000) + 60,
		permit: { id: crypto.randomUUID(), instance: instanceId }, ...extra,
	});
	const create = async (token: string) => {
		const res = await call(token, "POST", "jobs", { ...input, owner: "spoof", ownerScope: "local", ownerName: "spoof" });
		expect(res.status).toBe(201);
		return await res.json() as Job;
	};
	const list = async (token: string) => {
		const res = await call(token, "GET", "jobs");
		expect(res.status).toBe(200);
		expect(res.headers.get("Cache-Control")).toContain("no-store");
		const { jobs } = await res.json();
		return jobs.map((job: Job) => job.id);
	};
	return { store, ticket, call, create, list, instanceId };
}

test("lists only scoped owners across restarts, including identical usernames, labels and subjects", async () => {
	const { store, ticket, create } = await setup();
	const mine = await create(ticket());
	expect(mine).toMatchObject({ owner: "user_1", ownerScope: "clerk:org_1", ownerName: "Same Name" });
	const sameName = await create(ticket({ sub: "user_2" }));
	const otherOrg = await create(ticket({ org: "org_2" }));
	const personal = await create(local);
	const unowned = await create(admin);
	const legacy = store.create("old", mine.chains, { owner: "user_1" });
	const { list, call } = await setup();
	expect(await list(ticket({ name: "Renamed", permit: undefined }))).toEqual([mine.id]);
	expect(await list(ticket({ sub: "user_2" }))).toEqual([sameName.id]);
	expect(await list(ticket({ org: "org_2" }))).toEqual([otherOrg.id]);
	expect(await list(local)).toEqual([personal.id]);
	expect(await list(otherLocal)).toEqual([]);
	for (const id of [unowned.id, legacy.id, personal.id, otherOrg.id]) {
		expect((await call(ticket(), "GET", "jobs/" + id)).status).toBe(404);
	}
	expect((await call(local, "GET", "jobs/" + mine.id)).status).toBe(404);
	expect(await list(admin)).toHaveLength(6);
	expect(await list(ticket({ role: "admin" }))).toHaveLength(6);
});

test("non-owners get the same response as a missing job before validation or side effects", async () => {
	const { store, ticket, create, call } = await setup();
	const mine = await create(ticket());
	const path = "jobs/" + mine.id;
	const before = store.get(mine.id);
	for (const [method, suffix] of [
		["GET", ""], ["PATCH", ""], ["DELETE", ""], ["POST", "/cancel"], ["POST", "/retry"],
		["GET", "/structure"], ["GET", "/archive"],
	]) {
		for (const other of [ticket({ sub: "user_2" }), local]) {
			const response = await call(other, method, path + suffix, method === "PATCH" ? { name: "" } : undefined);
			expect(response.status).toBe(404);
			expect(await response.json()).toEqual({ error: "job not found" });
		}
	}
	expect(store.get(mine.id)).toEqual(before);
	expect((await call(ticket({ exp: 1 }), "GET", path)).status).toBe(401);
});

test("owners and admins can read, edit, cancel, retry and delete without transferring ownership", async () => {
	const { ticket, create, call, store } = await setup();
	for (const actor of [() => ticket({ name: "Updated" }), () => admin, () => ticket({ role: "admin", sub: "user_2" })]) {
		const job = await create(ticket());
		const path = "jobs/" + job.id;
		expect((await call(actor(), "GET", path)).status).toBe(200);
		const edited = await call(actor(), "PATCH", path, { name: "edited", owner: "other", ownerScope: "local", ownerName: "fake" });
		expect(edited.status).toBe(200);
		expect(await edited.json()).toMatchObject({ name: "edited", owner: "user_1", ownerScope: "clerk:org_1", ownerName: "Same Name" });
		expect((await call(actor(), "POST", path + "/cancel")).status).toBe(200);
		expect(store.get(job.id)?.status).toBe("cancelled");
		expect((await call(ticket({ sub: "user_2" }), "POST", path + "/retry")).status).toBe(404);
		expect(store.get(job.id)?.status).toBe("cancelled");
		expect((await call(actor(), "POST", path + "/retry")).status).toBe(200);
		expect(store.get(job.id)?.status).toBe("queued");
		expect((await call(actor(), "DELETE", path)).status).toBe(204);
		expect(store.get(job.id)).toBeUndefined();
	}
});

test("finished structures and archives follow the same authorization policy", async () => {
	const { ticket, create, call, store } = await setup();
	const job = await create(local);
	store.writeResult(job.id, "test result");
	store.update(job.id, { status: "done" });
	for (const suffix of ["/structure", "/archive"]) {
		const path = "jobs/" + job.id + suffix;
		for (const denied of [ticket(), otherLocal]) expect((await call(denied, "GET", path)).status).toBe(404);
		for (const allowed of [local, admin, ticket({ role: "admin" })]) expect((await call(allowed, "GET", path)).status).toBe(200);
	}
});

test("AlphaFold 3 requires a non-commercial, scoped, model-specific permit on every admission", async () => {
	const { call, ticket, create, store, instanceId } = await setup();
	const permit = (extra: Partial<TicketClaims> = {}) => ticket({
		commercial: false, permit: { id: crypto.randomUUID(), instance: instanceId, model: "alphafold3" }, ...extra,
	});
	const body = { ...input, model: "alphafold3", commercial: false, af3Approval: "clerk:org_1" };
	for (const token of [admin, local, ticket(), ticket({ commercial: false }), permit({ commercial: true, role: "admin" }),
		permit({ commercial: undefined }), ticket({ commercial: false, permit: { id: crypto.randomUUID(), instance: instanceId, model: "boltz2" } })]) {
		expect((await call(token, "POST", "jobs", body)).status).toBe(403);
	}
	expect((await (await call(permit({ commercial: true }), "GET", "info")).json()).allowAlphaFold3).toBe(false);
	expect((await (await call(permit(), "GET", "info")).json()).allowAlphaFold3).toBe(true);
	expect((await call(permit(), "POST", "jobs", body)).status).toBe(201);
	const job = await create(ticket({ commercial: true }));
	const path = "jobs/" + job.id;
	expect((await call(permit({ commercial: true }), "PATCH", path, body)).status).toBe(403);
	expect((await call(permit(), "PATCH", path, body)).status).toBe(200);
	expect(store.get(job.id)?.af3Approval).toBe("clerk:org_1");
	expect((await call(permit({ role: "admin", org: "org_2" }), "PATCH", path, { name: "new" })).status).toBe(403);
	expect((await call(ticket({ commercial: true }), "PATCH", path, { name: "new" })).status).toBe(403);
	expect((await call(admin, "POST", path + "/cancel")).status).toBe(200);
	expect((await call(permit({ commercial: true }), "POST", path + "/retry")).status).toBe(403);
	expect(store.get(job.id)?.status).toBe("cancelled");
	expect((await call(permit(), "POST", path + "/retry")).status).toBe(200);
	expect((await call(ticket(), "PATCH", path, { model: "boltz1" })).status).toBe(200);
	expect(store.get(job.id)?.af3Approval).toBeUndefined();
});
