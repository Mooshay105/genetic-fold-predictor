import { isLocalEngine, type LocalEngine } from "./models";
import { createHmac, timingSafeEqual } from "node:crypto";

/** Start of every ticket, so fold-server can tell tickets from plain tokens. */
export const TICKET_PREFIX = "gfp1.";

/** How long a ticket stays valid, in seconds. */
export const TICKET_LIFETIME_SECONDS = 5 * 60;

/** Longest display name a ticket carries. */
export const MAX_TICKET_NAME_LENGTH = 80;

/** Who a ticket speaks for, signed by the site with the server's admin token. */
export type TicketClaims = {
	/** Clerk user ID. */
	sub: string;
	/** Display name shown next to the jobs the user adds. */
	name: string;
	/** Clerk organization ID the server belongs to. */
	org: string;
	/** `admin` for organization admins, who can manage the server; `user` for everyone else. */
	role: "admin" | "user";
	/** Expiry, in seconds since the Unix epoch. */
	exp: number;
	/** A single job admission bound to a server process. */
	permit?: { id: string; instance: string; model?: LocalEngine };
	/** Only an explicit false permits non-commercial-only models. */
	commercial?: boolean;
};

function sign(secret: string, payload: string): string {
	return createHmac("sha256", secret).update(payload).digest("base64url");
}

/**
 * Trims a display name to printable characters and at most {@link MAX_TICKET_NAME_LENGTH} characters.
 * @param name The name to clean.
 * @returns The cleaned name, or `"member"` when nothing is left.
 */
export function cleanTicketName(name: string): string {
	const clean = name.replace(/[\u0000-\u001f\u007f]+/g, " ").trim().slice(0, MAX_TICKET_NAME_LENGTH).trim();
	return clean || "member";
}

/**
 * Signs a ticket that lets an organization member use a fold server without seeing its token.
 * @param secret The fold server's admin token.
 * @param claims Who the ticket is for and when it expires.
 * @returns The ticket, sent as `Authorization: Bearer <ticket>`.
 */
export function signTicket(secret: string, claims: TicketClaims): string {
	const payload = Buffer.from(JSON.stringify({ ...claims, name: cleanTicketName(claims.name) })).toString("base64url");
	return `${TICKET_PREFIX}${payload}.${sign(secret, payload)}`;
}

/**
 * Checks a ticket's signature and expiry.
 * @param secret The fold server's admin token.
 * @param ticket The ticket from the `Authorization` header.
 * @param now The current time in milliseconds.
 * @returns The claims, or null when the ticket is malformed, forged or expired.
 */
export function verifyTicket(secret: string, ticket: string, now = Date.now()): TicketClaims | null {
	if (!ticket.startsWith(TICKET_PREFIX)) return null;
	const [payload, signature, ...rest] = ticket.slice(TICKET_PREFIX.length).split(".");
	if (!payload || !signature || rest.length > 0) return null;
	const expected = Buffer.from(sign(secret, payload));
	const given = Buffer.from(signature);
	if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
	let claims: Record<string, unknown>;
	try {
		claims = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
	} catch {
		return null;
	}
	if (!claims || typeof claims !== "object") return null;
	const { sub, name, org, role, exp } = claims;
	if (typeof sub !== "string" || typeof name !== "string" || typeof org !== "string" || !sub.trim() || !org.trim()) return null;
	if (role !== "admin" && role !== "user") return null;
	if (typeof exp !== "number" || !Number.isFinite(exp) || exp * 1000 <= now) return null;
	const policy = typeof claims.commercial === "boolean" ? { commercial: claims.commercial } : {};
	const permit = claims.permit;
	if (permit !== undefined) {
		if (!permit || typeof permit !== "object" || !("id" in permit) || !("instance" in permit)) return null;
		if (typeof permit.id !== "string" || typeof permit.instance !== "string") return null;
		const model = "model" in permit ? permit.model : undefined;
		if (model !== undefined && !isLocalEngine(model)) return null;
		return { sub, name: cleanTicketName(name), org, role, exp, ...policy, permit: { id: permit.id, instance: permit.instance, model } };
	}
	return { sub, name: cleanTicketName(name), org, role, exp, ...policy };
}
