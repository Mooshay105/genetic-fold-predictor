/** Key in an organization's private metadata that holds its fold servers. */
export const ORG_SERVERS_KEY = "foldServers";

/** Most fold servers one organization can add. */
export const MAX_ORG_SERVERS = 20;

/** Longest fold server name. */
export const MAX_SERVER_NAME_LENGTH = 60;

/** A fold server as stored in the organization's private metadata, token included. */
export type StoredServer = {
	/** Random ID used by the site. */
	id: string;
	/** Name members see. */
	name: string;
	/** Base URL, without a trailing slash or token. */
	url: string;
	/** The server's admin token, which never leaves the site's server. */
	token: string;
	/** When it was added, as an ISO timestamp. */
	addedAt: string;
	/** Display name of the admin who added it. */
	addedBy: string;
};

/** A fold server as members see it, without its token. */
export type OrgServer = Omit<StoredServer, "token">;

/**
 * Reads the fold servers from an organization's private metadata, skipping anything malformed.
 * @param metadata The organization's private metadata.
 * @returns The stored servers.
 */
export function readStoredServers(metadata: unknown): StoredServer[] {
	if (!metadata || typeof metadata !== "object") return [];
	const list = (metadata as Record<string, unknown>)[ORG_SERVERS_KEY];
	if (!Array.isArray(list)) return [];
	return list.filter(
		(item): item is StoredServer =>
			!!item &&
			typeof item === "object" &&
			["id", "name", "url", "token", "addedAt", "addedBy"].every((key) => typeof item[key] === "string"),
	);
}

/**
 * Removes the token from a stored server so it can be sent to the browser.
 * @param server The stored server.
 * @returns The server without its token.
 */
export function toOrgServer({ id, name, url, addedAt, addedBy }: StoredServer): OrgServer {
	return { id, name, url, addedAt, addedBy };
}

/**
 * Trims a server name and checks its length.
 * @param name The name an admin typed.
 * @returns The trimmed name, or null when it is empty or longer than {@link MAX_SERVER_NAME_LENGTH}.
 */
export function readServerName(name: unknown): string | null {
	if (typeof name !== "string") return null;
	const trimmed = name.trim();
	return trimmed.length > 0 && trimmed.length <= MAX_SERVER_NAME_LENGTH ? trimmed : null;
}
