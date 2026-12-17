import { testProvider } from "./screening-fixture";
import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Job } from "../../utils/fold-server-api";
import { signTicket } from "../../utils/server-ticket";
import { AuditLog } from "./audit";
import { createHandler } from "./http";
import { JobQueue } from "./queue";
import { AdminOptions, ServerStatus, toStatusJob } from "./status";
import { JobStore } from "./store";

const TOKEN = "status-token-0123456789";

const status: ServerStatus = {
	version: "0.2.0",
	startedAt: "2026-11-29T00:00:00.000Z",
	dataDir: "/data",
	apiAddress: "127.0.0.1:8765",
	boltz: { command: "boltz", found: true, accelerator: "cpu", msaServer: false, memoryLimit: "75%" },
	system: {
		cores: 4,
		cpuPercent: 50,
		load: 2,
		memory: { used: 8 * 1024 ** 3, total: 16 * 1024 ** 3 },
		swap: { used: 1024 ** 3, total: 8 * 1024 ** 3 },
	},
	jobs: [],
	log: [{ at: "2026-11-29T00:00:00.000Z", text: "hello" }],
	canUpdate: true,
	channel: "stable",
	available: null,
	emergencyUpdates: true,
	update: null,
};

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-status-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function setup(overrides: Partial<AdminOptions> = {}, withAdmin = true) {
	let updates = 0;
	const store = new JobStore(dir);
	const queue = new JobQueue(store, () => new Promise(() => {}), undefined, { requiredProvider: testProvider.name });
	const handle = createHandler({ screening: { provider: testProvider },
		store,
		queue,
		token: TOKEN,
		users: { alice: "alice-token-0123456789" },
		origins: [],
		version: "0.2.0",
		...(withAdmin
			? {
					admin: {
						status: () => status,
						checkUpdate: async () => ({ current: "0.2.0", latest: "0.2.1", available: true, url: "", channel: "stable", newer: [] }),
						update: async () => {
							updates++;
							return { version: "0.2.1" };
						},
						...overrides,
					},
				}
			: {}),
	});
	const call = async (method: string, path: string, token = TOKEN, body?: unknown) => {
		const response = await handle(
			new Request(`http://localhost:8765${path}`, {
				method,
				headers: { Authorization: `Bearer ${token}` },
				body: body === undefined ? undefined : JSON.stringify(body),
			}),
		);
		return { status: response.status, body: await response.json() };
	};
	return { call, updates: () => updates };
}

function ticket(role: "admin" | "user", instance?: string) {
	return signTicket(TOKEN, { sub: "user_1", name: "Ada", org: "org_1", role, permit: instance ? { instance, id: "once" } : undefined, exp: Date.now() / 1000 + 60 });
}

test("admins read the status and start updates", async () => {
	const { call, updates } = setup();
	expect(await call("GET", "/api/admin/status")).toEqual({ status: 200, body: status });
	expect((await call("GET", "/api/admin/status", ticket("admin"))).status).toBe(200);
	const check = await call("POST", "/api/admin/update/check");
	expect(check.body.available).toBe(true);
	const update = await call("POST", "/api/admin/update", ticket("admin"));
	expect(update).toEqual({ status: 202, body: { version: "0.2.1" } });
	expect(updates()).toBe(1);
});

test("members and per-user tokens cannot manage the server", async () => {
	const { call, updates } = setup();
	expect((await call("GET", "/api/admin/status", ticket("user"))).status).toBe(403);
	expect((await call("POST", "/api/admin/update", "alice-token-0123456789")).status).toBe(403);
	expect((await call("GET", "/api/admin/status", "wrong")).status).toBe(401);
	expect(updates()).toBe(0);
});

test("reports update failures and unknown admin routes", async () => {
	const { call } = setup({
		update: async () => {
			throw new Error("no network");
		},
	});
	expect(await call("POST", "/api/admin/update")).toEqual({ status: 502, body: { error: "no network" } });
	expect((await call("GET", "/api/admin/update")).status).toBe(404);
	expect((await setup({}, false).call("GET", "/api/admin/status")).status).toBe(404);
});

test("tells callers their role and records who added each job", async () => {
	const { call } = setup();
	expect((await call("GET", "/api/info")).body).toMatchObject({ role: "admin" });
	expect((await call("GET", "/api/info")).body.user).toBeUndefined();
	expect((await call("GET", "/api/info", ticket("user"))).body).toMatchObject({ role: "user", user: "Ada" });
	const chains = [{ id: "A", type: "protein", sequence: "MGREEPLNHV" }];
	const instance = (await call("GET", "/api/info")).body.instanceId;
	const authorized = ticket("user", instance);
	const body = { name: "mine", chains };
	expect((await call("POST", "/api/jobs", ticket("user"), body)).status).toBe(403);
	expect((await call("POST", "/api/jobs", ticket("admin", "old-instance"), body)).status).toBe(403);
	const created = await call("POST", "/api/jobs", authorized, body);
	expect(created.body.owner).toBe("user_1");
	expect((await call("POST", "/api/jobs", authorized, body)).status).toBe(403);
	expect((await call("PATCH", "/api/jobs/" + created.body.id, authorized, body)).status).toBe(403);
	expect((await call("POST", "/api/jobs", TOKEN, { name: "cli", chains })).body.owner).toBeUndefined();
});

test("summarises jobs for the admin status without their sequences", () => {
	const job: Job = {
		id: "j1",
		name: "complex",
		status: "failed",
		chains: [
			{ id: "A", type: "protein", sequence: "MGREE" },
			{ id: "B", type: "rna", sequence: "ACGU" },
		],
		owner: "Ada",
		createdAt: "2026-11-29T00:00:00.000Z",
		updatedAt: "2026-11-29T00:01:00.000Z",
		startedAt: "2026-11-29T00:00:10.000Z",
		finishedAt: "2026-11-29T00:00:20.000Z",
		error: "boom",
	};
	expect(toStatusJob(job)).toEqual({
		id: "j1",
		name: "complex",
		status: "failed",
		position: undefined,
		chains: 2,
		residues: 9,
		owner: "Ada",
		createdAt: "2026-11-29T00:00:00.000Z",
		startedAt: "2026-11-29T00:00:10.000Z",
		finishedAt: "2026-11-29T00:00:20.000Z",
		error: "boom",
	});
	expect(JSON.stringify(toStatusJob(job))).not.toContain("MGREE");
	expect(toStatusJob({ ...job, owner: "user_1", ownerName: "Ada" })).toMatchObject({ owner: "user_1", ownerName: "Ada" });
});

test("admins see the refusal log and turn it on or off; refusals are recorded without sequences", async () => {
	const store = new JobStore(dir);
	const queue = new JobQueue(store, () => new Promise(() => {}));
	const toggles: boolean[] = [];
	const audit = new AuditLog(dir, { onToggle: (enabled) => toggles.push(enabled) });
	let down = false;
	const handle = createHandler({
		screening: {
			provider: {
				name: "example",
				screen: async () => {
					if (down) throw new Error("offline");
					return { allowed: false, reason: "Sequence of concern." };
				},
			},
		},
		audit,
		store,
		queue,
		token: TOKEN,
		users: { alice: "alice-token-0123456789" },
		origins: [],
		version: "0.2.0",
		admin: {
			status: () => status,
			checkUpdate: async () => ({ current: "0.2.0", latest: "0.2.0", available: false, url: "", channel: "stable", newer: [] }),
			update: async () => ({ version: "0.2.0" }),
		},
	});
	const call = async (method: string, path: string, token = TOKEN, body?: unknown) => {
		const response = await handle(new Request(`http://localhost:8765${path}`, { method, headers: { Authorization: `Bearer ${token}` }, body: body === undefined ? undefined : JSON.stringify(body) }));
		return { status: response.status, body: await response.json() };
	};
	const job = { name: "x", chains: [{ id: "A", type: "protein", sequence: "MKTAYIAK" }] };
	expect(await call("POST", "/api/jobs", "alice-token-0123456789", job)).toEqual({ status: 403, body: { error: "Sequence of concern." } });
	down = true;
	expect((await call("POST", "/api/jobs", "alice-token-0123456789", job)).status).toBe(503);

	const read = await call("GET", "/api/admin/status");
	expect(read.body.audit).toMatchObject({ enabled: true, retentionDays: 30 });
	expect(read.body.audit.entries).toEqual([
		{ at: expect.any(String), kind: "fold", outcome: "unavailable", provider: "example", requester: "alice", scope: "local" },
		{ at: expect.any(String), kind: "fold", outcome: "refused", provider: "example", requester: "alice", scope: "local" },
	]);
	expect(JSON.stringify(read.body)).not.toContain("MKTAYIAK");

	expect((await call("POST", "/api/admin/audit", "alice-token-0123456789", { enabled: false })).status).toBe(403);
	expect((await call("POST", "/api/admin/audit", TOKEN, { enabled: "no" })).status).toBe(400);
	expect((await call("POST", "/api/admin/audit", ticket("admin"), { enabled: false })).body).toMatchObject({ enabled: false });
	expect(toggles).toEqual([false]);
	await call("POST", "/api/jobs", "alice-token-0123456789", job);
	expect(audit.list()).toHaveLength(2);
	await queue.close();
});
