"use server";

import { randomUUID } from "node:crypto";
import { auth, clerkClient, currentUser } from "@clerk/nextjs/server";
import { ServerConnection, parseServerLink } from "./fold-server-api";
import {
	MAX_ORG_SERVERS,
	MAX_SERVER_NAME_LENGTH,
	ORG_SERVERS_KEY,
	OrgServer,
	StoredServer,
	readServerName,
	readStoredServers,
	toOrgServer,
} from "./org-servers";
import { TICKET_LIFETIME_SECONDS, signTicket } from "./server-ticket";

/** Clerk's role key for organization admins. */
const ADMIN_ROLE = "org:admin";

/** The fold servers of the signed-in user's active organization. */
export type OrgServerList = {
	/** Whether anyone is signed in. */
	signedIn: boolean;
	/** The active organization, or null when the user has not picked or joined one. */
	orgId: string | null;
	/** Whether the user is an admin of that organization. */
	isAdmin: boolean;
	/** Its fold servers, without their tokens. */
	servers: OrgServer[];
};

/** A server action's outcome. */
export type ActionResult<T> = { ok: true; value: T } | { ok: false; message: string };

/** A connection to an organization's fold server that uses a ticket instead of the server's token. */
export type TicketConnection = {
	/** The server's URL and the ticket to send as its bearer token. */
	connection: ServerConnection;
	/** When the ticket stops working, in milliseconds since the Unix epoch. */
	expiresAt: number;
	/** Whether the ticket lets the holder manage the server. */
	admin: boolean;
};

async function session() {
	const { userId, orgId, orgRole } = await auth();
	return { userId, orgId: orgId ?? null, isAdmin: !!orgId && orgRole === ADMIN_ROLE };
}

async function displayName(): Promise<string> {
	const user = await currentUser();
	return user?.fullName || user?.username || user?.primaryEmailAddress?.emailAddress || "member";
}

async function loadServers(orgId: string) {
	const client = await clerkClient();
	const org = await client.organizations.getOrganization({ organizationId: orgId });
	const metadata = (org.privateMetadata ?? {}) as Record<string, unknown>;
	return { client, metadata, servers: readStoredServers(metadata) };
}

async function saveServers(orgId: string, change: (servers: StoredServer[]) => StoredServer[] | null): Promise<OrgServer[] | null> {
	const { client, metadata, servers } = await loadServers(orgId);
	const next = change(servers);
	if (next === null) return null;
	await client.organizations.replaceOrganizationMetadata(orgId, {
		privateMetadata: { ...metadata, [ORG_SERVERS_KEY]: next },
	});
	return next.map(toOrgServer);
}

function failure(error: unknown): { ok: false; message: string } {
	console.error(error);
	return { ok: false, message: "Could not reach the account service. Try again in a moment." };
}

/**
 * Lists the fold servers of the signed-in user's active organization.
 * @returns Who is signed in, their organization and role, and its servers.
 */
export async function listOrgServers(): Promise<ActionResult<OrgServerList>> {
	try {
		const { userId, orgId, isAdmin } = await session();
		if (!userId || !orgId) return { ok: true, value: { signedIn: !!userId, orgId, isAdmin: false, servers: [] } };
		const { servers } = await loadServers(orgId);
		return { ok: true, value: { signedIn: true, orgId, isAdmin, servers: servers.map(toOrgServer) } };
	} catch (error) {
		return failure(error);
	}
}

/**
 * Signs a short-lived ticket that lets the signed-in member use one of their organization's fold servers.
 * Organization admins get an admin ticket, which can also manage the server.
 * @param serverId The server's ID.
 * @returns The server URL and ticket, or why there is none.
 */
export async function getServerTicket(serverId: string): Promise<ActionResult<TicketConnection>> {
	try {
		const { userId, orgId, isAdmin } = await session();
		if (!userId) return { ok: false, message: "Sign in to use your organization's fold servers." };
		if (!orgId) return { ok: false, message: "Join or pick an organization to use its fold servers." };
		const { servers } = await loadServers(orgId);
		const server = servers.find((item) => item.id === serverId);
		if (!server) return { ok: false, message: "That fold server is no longer in your organization." };
		const exp = Math.floor(Date.now() / 1000) + TICKET_LIFETIME_SECONDS;
		const token = signTicket(server.token, { sub: userId, name: await displayName(), org: orgId, role: isAdmin ? "admin" : "user", exp });
		return { ok: true, value: { connection: { url: server.url, token }, expiresAt: exp * 1000, admin: isAdmin } };
	} catch (error) {
		return failure(error);
	}
}

/**
 * Adds a fold server to the active organization, or replaces the one with the same URL. Admins only.
 * @param name The name members see.
 * @param link The link `fold-server start` prints, with the admin token.
 * @returns The organization's servers afterwards.
 */
export async function addOrgServer(name: string, link: string): Promise<ActionResult<OrgServer[]>> {
	const cleanName = readServerName(name);
	if (cleanName === null) return { ok: false, message: `Give the server a name of 1 to ${MAX_SERVER_NAME_LENGTH} characters.` };
	const parsed = parseServerLink(link);
	if (!parsed.ok) return parsed;
	try {
		const { userId, orgId, isAdmin } = await session();
		if (!userId || !orgId || !isAdmin) return { ok: false, message: "Only organization admins can add fold servers." };
		const addedBy = await displayName();
		const servers = await saveServers(orgId, (servers) => {
			const others = servers.filter((server) => server.url !== parsed.connection.url);
			if (others.length >= MAX_ORG_SERVERS) return null;
			return [
				...others,
				{
					id: randomUUID(),
					name: cleanName,
					url: parsed.connection.url,
					token: parsed.connection.token,
					addedAt: new Date().toISOString(),
					addedBy,
				},
			];
		});
		if (servers === null) return { ok: false, message: `An organization can have at most ${MAX_ORG_SERVERS} fold servers.` };
		return { ok: true, value: servers };
	} catch (error) {
		return failure(error);
	}
}

/**
 * Removes a fold server from the active organization. Admins only.
 * @param serverId The server's ID.
 * @returns The organization's servers afterwards.
 */
export async function removeOrgServer(serverId: string): Promise<ActionResult<OrgServer[]>> {
	try {
		const { userId, orgId, isAdmin } = await session();
		if (!userId || !orgId || !isAdmin) return { ok: false, message: "Only organization admins can remove fold servers." };
		const servers = await saveServers(orgId, (servers) => servers.filter((server) => server.id !== serverId));
		return { ok: true, value: servers ?? [] };
	} catch (error) {
		return failure(error);
	}
}
