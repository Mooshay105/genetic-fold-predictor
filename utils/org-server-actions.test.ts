import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test";
import * as screening from "./biosecurity";
import { ORG_SERVERS_KEY, StoredServer } from "./org-servers";
import { verifyTicket } from "./server-ticket";

type Session = { userId: string | null; orgId?: string | null; orgRole?: string | null };

let session: Session;
let metadata: Record<string, unknown>;
let writes: { orgId: string; privateMetadata: Record<string, unknown> }[];
let failing: boolean;
let storageDown = false;
const realConsoleError = console.error;

const db = drizzle(createClient({ url: "file::memory:" }));
mock.module("./quota-db", () => ({ quotaDatabase: () => {
	if (storageDown) throw new Error("database unavailable");
	return db;
} }));

mock.module("@clerk/nextjs/server", () => ({
	auth: async () => session,
	currentUser: async () => ({ fullName: "Ada Lovelace", username: null, primaryEmailAddress: null }),
	clerkClient: async () => ({
		organizations: {
			getOrganization: async ({ organizationId }: { organizationId: string }) => {
				if (failing) throw new Error("clerk down");
				return { id: organizationId, name: "Lab", privateMetadata: metadata };
			},
			updateOrganizationMetadata: async (orgId: string, params: { privateMetadata: Record<string, unknown> }) => {
				writes.push({ orgId, privateMetadata: params.privateMetadata });
				metadata = { ...metadata, ...params.privateMetadata };
				return { id: orgId, name: "Lab", privateMetadata: metadata };
			},
		},
	}),
}));

const { authorizeJob, addOrgServer, getServerTicket, listOrgServers, removeOrgServer } = await import("./org-server-actions");

const TOKEN = "server-admin-token-0123456789";
const stored: StoredServer = {
	id: "s1",
	name: "Lab iMac",
	url: "https://imac.example.ts.net",
	token: TOKEN,
	addedAt: "2026-12-01T00:00:00.000Z",
	addedBy: "Grace",
};

beforeEach(() => {
	session = { userId: "user_1", orgId: "org_1", orgRole: "org:member" };
	metadata = { other: true, [ORG_SERVERS_KEY]: [stored] };
	writes = [];
	failing = false;
	console.error = () => {};
});

afterEach(() => {
	mock.restore();
	console.error = realConsoleError;
});

test("lists the organization's servers without their tokens", async () => {
	const result = await listOrgServers();
	expect(result).toEqual({
		ok: true,
		value: {
			signedIn: true,
			orgId: "org_1",
			isAdmin: false,
			servers: [{ id: "s1", name: "Lab iMac", url: stored.url, addedAt: stored.addedAt, addedBy: "Grace" }],
		},
	});
	expect(JSON.stringify(result)).not.toContain(TOKEN);
});

test("rejects guests and lists nothing for signed-in users without an organization", async () => {
	session = { userId: null };
	expect(await listOrgServers()).toMatchObject({ ok: false, status: 401 });
	session = { userId: "user_1", orgId: null };
	expect(await listOrgServers()).toEqual({ ok: true, value: { signedIn: true, orgId: null, isAdmin: false, servers: [] } });
});

test("signs member and admin tickets with the server's token", async () => {
	const member = await getServerTicket("s1");
	if (!member.ok) throw new Error(member.message);
	expect(member.value.connection.url).toBe(stored.url);
	expect(member.value.admin).toBe(false);
	expect(verifyTicket(TOKEN, member.value.connection.token)).toMatchObject({ sub: "user_1", name: "Ada Lovelace", org: "org_1", role: "user" });
	expect(member.value.expiresAt).toBeGreaterThan(Date.now());
	expect(member.value.expiresAt).toBeLessThanOrEqual(Date.now() + 300_000);
	expect(verifyTicket(TOKEN, member.value.connection.token, member.value.expiresAt)).toBeNull();

	session.orgRole = "org:admin";
	const admin = await getServerTicket("s1");
	if (!admin.ok) throw new Error(admin.message);
	expect(verifyTicket(TOKEN, admin.value.connection.token)?.role).toBe("admin");
	expect(admin.value.expiresAt).toBeLessThanOrEqual(Date.now() + 300_000);
});

test("refuses tickets without a session, organization or matching server", async () => {
	expect((await getServerTicket("nope")).ok).toBe(false);
	session = { userId: "user_1", orgId: null };
	expect((await getServerTicket("s1")).ok).toBe(false);
	session = { userId: null };
	expect((await getServerTicket("s1")).ok).toBe(false);
	session = { userId: "user_1", orgId: "org_1" };
	failing = true;
	expect(await getServerTicket("s1")).toEqual({ ok: false, message: "Could not reach the account service. Try again in a moment." });
});

test("only admins add and remove servers, keeping other metadata", async () => {
	expect((await addOrgServer("New", "https://new.example.ts.net/#token=abcdefghijklmnop")).ok).toBe(false);
	expect((await removeOrgServer("s1")).ok).toBe(false);
	expect(writes).toEqual([]);

	session.orgRole = "org:admin";
	const added = await addOrgServer(" New ", "https://new.example.ts.net/#token=abcdefghijklmnop");
	if (!added.ok) throw new Error(added.message);
	expect(added.value.map((server) => server.name)).toEqual(["Lab iMac", "New"]);
	expect(added.value[1].addedBy).toBe("Ada Lovelace");
	expect(JSON.stringify(added.value)).not.toContain("abcdefghijklmnop");
	expect(metadata.other).toBe(true);
	expect(Object.keys(writes[0].privateMetadata)).toEqual([ORG_SERVERS_KEY]);

	const replaced = await addOrgServer("iMac again", `${stored.url}/#token=fresh-token-0123456789`);
	if (!replaced.ok) throw new Error(replaced.message);
	expect(replaced.value.map((server) => server.name)).toEqual(["New", "iMac again"]);

	const removed = await removeOrgServer(replaced.value[0].id);
	expect(removed.ok && removed.value.map((server) => server.name)).toEqual(["iMac again"]);
});

test("checks the name, link and server limit before saving", async () => {
	session.orgRole = "org:admin";
	expect(await addOrgServer(" ", "https://x.example/#token=abc")).toMatchObject({ ok: false });
	expect(await addOrgServer("x", "not a link")).toEqual({ ok: false, message: "That is not a valid link." });
	metadata = {
		[ORG_SERVERS_KEY]: Array.from({ length: 20 }, (_, i) => ({ ...stored, id: `s${i}`, url: `https://s${i}.example` })),
	};
	expect(await addOrgServer("one more", "https://more.example/#token=abcdefghijklmnop")).toEqual({
		ok: false,
		message: "An organization can have at most 20 fold servers.",
	});
	expect(writes).toEqual([]);
});

test("refuses all site job permits without screening while retaining read access", async () => {
	for (const role of ["org:member", "org:admin"]) {
		session.orgRole = role;
		for (const job of [authorizeJob(), authorizeJob("s1"), authorizeJob("s1", crypto.randomUUID())]) {
			expect(await job).toEqual({ ok: false, status: 503, message: screening.SCREENING_PAUSED });
		}
		expect((await getServerTicket("s1")).ok).toBe(true);
	}
});

test("authorizes personal and organization attempts without exposing server credentials", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	expect(await authorizeJob()).toEqual({ ok: true, value: null });
	const instance = crypto.randomUUID();
	const result = await authorizeJob("s1", instance);
	if (!result.ok || !result.value) throw new Error("missing job permit");
	const claims = verifyTicket(TOKEN, result.value.token);
	expect(claims).toMatchObject({ sub: "user_1", org: "org_1", permit: { instance } });
	expect(claims!.exp * 1000).toBeLessThanOrEqual(Date.now() + 60_000);
	expect((await authorizeJob("s1", "invalid")).ok).toBe(false);
	expect((await authorizeJob("missing", instance)).ok).toBe(false);
});

test("guests cannot use actions or API routes", async () => {
	session = { userId: null };
	const { GET } = await import("../app/api/version/route");
	const { POST } = await import("../app/api/heartbeat/route");
	const { runProteinMpnn, runRfdiffusion, runRfd4Proteina } = await import("./design-actions");
	const req = new Request("https://example.test");
	expect((await GET(req)).status).toBe(401);
	expect((await POST(req)).status).toBe(401);
	for (const result of await Promise.all([
		authorizeJob(), listOrgServers(), addOrgServer("", ""), removeOrgServer("s1"), getServerTicket("s1"),
		runProteinMpnn({ inputPdb: "" }), runRfdiffusion({ contigs: "" }), runRfd4Proteina({ task: "generation", inputCif: "" }),
	])) expect(result).toMatchObject({ ok: false, status: 401 });
});

test("kill switch blocks work but Turso outages only block heartbeats", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	const old = process.env.WORK_KILL_SWITCH;
	try {
		process.env.WORK_KILL_SWITCH = "on";
		expect(await authorizeJob()).toMatchObject({ ok: false, status: 503, message: "Work is temporarily unavailable." });
		delete process.env.WORK_KILL_SWITCH;
		storageDown = true;
		expect((await getServerTicket("s1")).ok).toBe(true);
		expect((await authorizeJob("s1", crypto.randomUUID())).ok).toBe(true);
		expect(await authorizeJob()).toEqual({ ok: true, value: null });
		expect((await listOrgServers()).ok).toBe(true);
		const { POST } = await import("../app/api/heartbeat/route");
		expect((await POST(new Request("https://example.test", { method: "POST" }))).status).toBe(503);
	} finally {
		storageDown = false;
		if (old === undefined) delete process.env.WORK_KILL_SWITCH;
		else process.env.WORK_KILL_SWITCH = old;
	}
});

test("heartbeat caps declared and streamed lengths and rate limits before parsing", async () => {
	session = { userId: "heartbeat" };
	const { POST } = await import("../app/api/heartbeat/route");
	const send = (body: string | ReadableStream, headers = {}) => POST(new Request("https://example.test", {
		method: "POST", body, headers,
	}));
	expect((await send("{}", { "content-length": "5000" })).status).toBe(413);
	expect((await send(new ReadableStream({
		start(controller) {
			controller.enqueue(new Uint8Array(2048));
			controller.enqueue(new Uint8Array(1));
			controller.close();
		},
	}))).status).toBe(413);
	for (let i = 0; i < 3; i++) expect((await send("{}")).status).toBe(400);
	expect((await send("{}")).status).toBe(429);
});

test("AlphaFold 3 explains how an eligible organization can confirm non-commercial use", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	session.userId = "licence-guidance";
	const result = await authorizeJob("s1", crypto.randomUUID(), "alphafold3");
	if (result.ok) throw new Error("unexpected approval");
	expect(result.message).toContain("organization admin");
	expect(result.message).toContain('"commercial": false');
	expect(result.message).toContain("private metadata in Clerk");
});

test("only explicitly non-commercial organizations receive AlphaFold 3 permits", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	session.userId = "licence-check";
	const instance = crypto.randomUUID();
	for (const value of [undefined, "false", true]) {
		metadata.commercial = value;
		expect(await authorizeJob("s1", instance, "alphafold3")).toMatchObject({ ok: false, message: expect.stringContaining("non-commercial") });
	}
	expect((await authorizeJob("s1", instance, "boltz2")).ok).toBe(true);
	metadata.commercial = false;
	expect((await authorizeJob(undefined, instance, "alphafold3")).ok).toBe(false);
	expect((await authorizeJob("s1", undefined, "alphafold3")).ok).toBe(false);
	const result = await authorizeJob("s1", instance, "alphafold3");
	if (!result.ok || !result.value) throw new Error("missing approval");
	expect(verifyTicket(TOKEN, result.value.token)).toMatchObject({ commercial: false, permit: { model: "alphafold3", instance } });
	metadata.commercial = true;
	expect((await authorizeJob("s1", instance, "alphafold3")).ok).toBe(false);
});
