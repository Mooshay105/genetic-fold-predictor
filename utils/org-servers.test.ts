import { expect, test } from "bun:test";
import { ORG_SERVERS_KEY, StoredServer, readServerName, readStoredServers, toOrgServer } from "./org-servers";

const server: StoredServer = {
	id: "s1",
	name: "Lab iMac",
	url: "https://imac.example.ts.net",
	token: "secret-token-0123456789",
	addedAt: "2026-12-01T00:00:00.000Z",
	addedBy: "Ada",
};

test("reads stored servers and skips malformed entries", () => {
	expect(readStoredServers({ [ORG_SERVERS_KEY]: [server, { id: "x" }, null, "nope"] })).toEqual([server]);
	expect(readStoredServers({ [ORG_SERVERS_KEY]: "nope" })).toEqual([]);
	expect(readStoredServers(null)).toEqual([]);
	expect(readStoredServers({})).toEqual([]);
});

test("drops the token before a server goes to the browser", () => {
	const shown = toOrgServer(server);
	expect(shown).toEqual({ id: "s1", name: "Lab iMac", url: server.url, addedAt: server.addedAt, addedBy: "Ada" });
	expect(JSON.stringify(shown)).not.toContain(server.token);
});

test("checks server names", () => {
	expect(readServerName("  Lab iMac ")).toBe("Lab iMac");
	expect(readServerName("   ")).toBeNull();
	expect(readServerName("x".repeat(61))).toBeNull();
	expect(readServerName(3)).toBeNull();
});
