"use server";

import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AF3_WARNING, isLocalEngine, type LocalEngine } from "./models";
import { workAccess } from "./work-access";
import { clerkClient, currentUser } from "@clerk/nextjs/server";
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
	const { client, servers } = await loadServers(orgId);
	const next = change(servers);
	if (next === null) return null;
	await client.organizations.updateOrganizationMetadata(orgId, {
		privateMetadata: { [ORG_SERVERS_KEY]: next },
	});
	return next.map(toOrgServer);
}

function failure(): { ok: false; message: string } {
	return { ok: false, message: "Could not reach the account service. Try again in a moment." };
}

async function serverAccess(kind: "request" | "job" = "request", shared = true) {
	try {
		const access = await workAccess(kind);
		if (!access.ok || !shared || !access.orgId) return access;
		const client = await clerkClient();
		const { data, totalCount } = await client.organizations.getOrganizationMembershipList({
			organizationId: access.orgId, userId: [access.userId], limit: 1,
		});
		const membership = data[0];
		if (totalCount !== 1 || data.length !== 1 || membership?.organization?.id !== access.orgId ||
			membership.publicUserData?.userId !== access.userId || !membership.role) {
			return { ok: false, message: "Your organization access changed. Refresh the page and select an organization." } as const;
		}
		return { ...access, isAdmin: access.isAdmin && membership.role === "org:admin" };
	} catch {
		return failure();
	}
}

/**
 * Lists the fold servers of the signed-in user's active organization.
 * @returns Who is signed in, their organization and role, and its servers.
 */
export async function listOrgServers(): Promise<ActionResult<OrgServerList>> {
	try {
		const access = await serverAccess();
		if (!access.ok) return access;
		const { orgId, isAdmin } = access;
		if (!orgId) return { ok: true, value: { signedIn: true, orgId, isAdmin: false, servers: [] } };
		const { servers } = await loadServers(orgId);
		return {
			ok: true,
			value: {
				signedIn: true, orgId, isAdmin, servers: servers.map(toOrgServer),
			},
		};
	} catch {
		return failure();
	}
}

/**
 * Signs a short-lived ticket that lets the signed-in member use one of their organization's fold servers.
 * Organization admins get an admin ticket, which can also manage the server.
 * @param serverId The server's ID.
 * @returns The server URL and ticket, or why there is none.
 */
export async function getServerTicket(serverId: string): Promise<ActionResult<TicketConnection>> {
	const access = await serverAccess();
	if (!access.ok) return access;
	return issueTicket(access, serverId);
}

/**
 * Reserves one job attempt without receiving inputs or personal server credentials.
 * @param serverId Organization server ID, omitted for personal connections.
 * @param instance Server process identifier advertised by updated servers.
 * @param model Effective engine for a create, edit or retry.
 * @returns A one-use connection for an organization or null for a personal connection.
 */
export async function authorizeJob(serverId?: string, instance?: string, model: LocalEngine = "boltz2"): Promise<ActionResult<ServerConnection | null>> {
	const access = await serverAccess("job", serverId !== undefined);
	if (!access.ok) return access;
	if (!isLocalEngine(model)) return { ok: false, message: "Unknown model." };
	if (model === "alphafold3" && (!serverId || !instance)) return { ok: false, message: AF3_WARNING };
	if (serverId === undefined) return { ok: true, value: null };
	if (instance !== undefined && !z.uuid().safeParse(instance).success) {
		return { ok: false, message: "Invalid fold-server instance." };
	}
	const result = await issueTicket(access, serverId, { id: randomUUID(), instance: instance ?? "legacy", model });
	return result.ok ? { ok: true, value: result.value.connection } : result;
}

async function issueTicket(
	{ userId, orgId, isAdmin }: { userId: string; orgId: string | null; isAdmin: boolean },
	serverId: string,
	permit?: { id: string; instance: string; model: LocalEngine },
): Promise<ActionResult<TicketConnection>> {
	if (!orgId) return { ok: false, message: "Join or pick an organization to use its fold servers." };
	try {
		const { servers, metadata } = await loadServers(orgId);
		const commercial = metadata.commercial !== false;
		if (commercial && permit?.model === "alphafold3") {
			return {
				ok: false,
				message: 'AlphaFold 3 is blocked because your organization is marked as commercial or hasn’t confirmed non-commercial use. If eligible, ask your organization admin to set "commercial": false in the organization’s private metadata in Clerk.',
			};
		}
		const server = servers.find((item) => item.id === serverId);
		if (!server) return { ok: false, message: "That fold server is no longer in your organization." };
		const exp = Math.floor(Date.now() / 1000) + (permit ? 60 : TICKET_LIFETIME_SECONDS);
		const token = signTicket(server.token, { sub: userId, name: await displayName(), org: orgId, role: isAdmin ? "admin" : "user", exp, permit, commercial });
		return { ok: true, value: { connection: { url: server.url, token }, expiresAt: exp * 1000, admin: isAdmin } };
	} catch {
		return failure();
	}
}

/**
 * Adds a fold server to the active organization, or replaces the one with the same URL. Admins only.
 * @param name The name members see.
 * @param link The link `fold-server start` prints, with the admin token.
 * @returns The organization's servers afterwards.
 */
export async function addOrgServer(name: string, link: string): Promise<ActionResult<OrgServer[]>> {
	try {
		const access = await serverAccess();
		if (!access.ok) return access;
		const { orgId, isAdmin } = access;
		if (!orgId || !isAdmin) return { ok: false, message: "Only organization admins can add fold servers." };
		const cleanName = readServerName(name);
		if (cleanName === null) return { ok: false, message: `Give the server a name of 1 to ${MAX_SERVER_NAME_LENGTH} characters.` };
		const parsed = parseServerLink(link);
		if (!parsed.ok) return parsed;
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
	} catch {
		return failure();
	}
}

/**
 * Removes a fold server from the active organization. Admins only.
 * @param serverId The server's ID.
 * @returns The organization's servers afterwards.
 */
export async function removeOrgServer(serverId: string): Promise<ActionResult<OrgServer[]>> {
	try {
		const access = await serverAccess();
		if (!access.ok) return access;
		const { orgId, isAdmin } = access;
		if (!orgId || !isAdmin) return { ok: false, message: "Only organization admins can remove fold servers." };
		const servers = await saveServers(orgId, (servers) => servers.filter((server) => server.id !== serverId));
		return { ok: true, value: servers ?? [] };
	} catch {
		return failure();
	}
}
