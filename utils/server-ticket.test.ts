import { expect, test } from "bun:test";
import { createHmac } from "node:crypto";
import { TICKET_PREFIX, TicketClaims, cleanTicketName, signTicket, verifyTicket } from "./server-ticket";

const SECRET = "server-admin-token-0123456789";
const NOW = Date.UTC(2026, 11, 1);
const claims: TicketClaims = { sub: "user_1", name: "Ada Lovelace", org: "org_1", role: "user", exp: NOW / 1000 + 60 };

test("keeps the gfp1. prefix that installed fold-servers check for", () => {
	expect(TICKET_PREFIX).toBe("gfp1.");
	expect(signTicket(SECRET, claims).startsWith("gfp1.")).toBe(true);
});

test("signs tickets that verify with the same secret", () => {
	const ticket = signTicket(SECRET, claims);
	expect(ticket.startsWith(TICKET_PREFIX)).toBe(true);
	expect(verifyTicket(SECRET, ticket, NOW)).toEqual(claims);
});

test("rejects tickets signed with another secret, changed, or expired", () => {
	const ticket = signTicket(SECRET, claims);
	expect(verifyTicket("other-secret-0123456789", ticket, NOW)).toBeNull();
	expect(verifyTicket(SECRET, ticket, NOW + 61_000)).toBeNull();
	const [payload, signature] = ticket.slice(TICKET_PREFIX.length).split(".");
	const forged = Buffer.from(JSON.stringify({ ...claims, role: "admin" })).toString("base64url");
	expect(verifyTicket(SECRET, `${TICKET_PREFIX}${forged}.${signature}`, NOW)).toBeNull();
	expect(verifyTicket(SECRET, `${TICKET_PREFIX}${payload}`, NOW)).toBeNull();
	expect(verifyTicket(SECRET, `${ticket}.extra`, NOW)).toBeNull();
	expect(verifyTicket(SECRET, SECRET, NOW)).toBeNull();
});

test("rejects well-signed tickets with bad claims", () => {
	const make = (body: unknown) => {
		const payload = Buffer.from(typeof body === "string" ? body : JSON.stringify(body)).toString("base64url");
		return `${TICKET_PREFIX}${payload}.${createHmac("sha256", SECRET).update(payload).digest("base64url")}`;
	};
	expect(verifyTicket(SECRET, make("not json"), NOW)).toBeNull();
	expect(verifyTicket(SECRET, make(null), NOW)).toBeNull();
	expect(verifyTicket(SECRET, make({ ...claims, role: "owner" }), NOW)).toBeNull();
	expect(verifyTicket(SECRET, make({ ...claims, exp: "soon" }), NOW)).toBeNull();
	expect(verifyTicket(SECRET, make({ ...claims, sub: 1 }), NOW)).toBeNull();
	expect(verifyTicket(SECRET, make({ ...claims, sub: " " }), NOW)).toBeNull();
	expect(verifyTicket(SECRET, make({ ...claims, org: "" }), NOW)).toBeNull();
	expect(verifyTicket(SECRET, make({ ...claims, commercial: "false" }), NOW)?.commercial).toBeUndefined();
	expect(verifyTicket(SECRET, make({ ...claims, permit: { id: "p", instance: "s", model: "unknown" } }), NOW)).toBeNull();
});

test("cleans display names", () => {
	expect(cleanTicketName("  Ada\nLovelace\u0000 ")).toBe("Ada Lovelace");
	expect(cleanTicketName("")).toBe("member");
	expect(cleanTicketName("x".repeat(200))).toHaveLength(80);
	expect(verifyTicket(SECRET, signTicket(SECRET, { ...claims, name: "\u0007" }), NOW)?.name).toBe("member");
});
