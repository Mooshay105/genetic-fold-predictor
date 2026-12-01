import { afterEach, beforeEach, expect, mock, test } from "bun:test";
import { ORG_SERVERS_KEY, StoredServer } from "./org-servers";
import { verifyTicket } from "./server-ticket";

type Session = { userId: string | null; orgId?: string | null; orgRole?: string | null };

let session: Session;
let metadata: Record<string, unknown>;
let writes: { orgId: string; privateMetadata: Record<string, unknown> }[];
let failing: boolean;
const realConsoleError = console.error;

mock.module("@clerk/nextjs/server", () => ({
	auth: async () => session,
	currentUser: async () => ({ fullName: "Ada Lovelace", username: null, primaryEmailAddress: null }),
	clerkClient: async () => ({
		organizations: {
			getOrganization: async ({ organizationId }: { organizationId: string }) => {
				if (failing) throw new Error("clerk down");
				return { id: organizationId, privateMetadata: metadata };
			},
			replaceOrganizationMetadata: async (orgId: string, params: { privateMetadata: Record<string, unknown> }) => {
				writes.push({ orgId, privateMetadata: params.privateMetadata });
				metadata = params.privateMetadata;
			},
		},
	}),
}));

const { addOrgServer, getServerTicket, listOrgServers, removeOrgServer } = await import("./org-server-actions");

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

test("lists nothing for signed-out users or users without an organization", async () => {
	session = { userId: null };
	expect(await listOrgServers()).toEqual({ ok: true, value: { signedIn: false, orgId: null, isAdmin: false, servers: [] } });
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

	session.orgRole = "org:admin";
	const admin = await getServerTicket("s1");
	if (!admin.ok) throw new Error(admin.message);
	expect(verifyTicket(TOKEN, admin.value.connection.token)?.role).toBe("admin");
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
	expect(writes[0].privateMetadata.other).toBe(true);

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
