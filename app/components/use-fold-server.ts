"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Job, ServerConnection, parseServerLink } from "@/utils/fold-server-api";
import { getServerInfo, listJobs } from "@/utils/fold-server-client";
import { TicketConnection, getServerTicket, listOrgServers } from "@/utils/org-server-actions";
import { OrgServer } from "@/utils/org-servers";

const STORAGE_KEY = "fold-server";
const POLL_MS = 15_000;
const TICKET_MARGIN_MS = 5 * 60_000;
const TICKET_RETRY_MS = 60_000;

type Saved = ServerConnection | { serverId: string } | { disconnected: true };

const listeners = new Set<() => void>();
let fallback: Saved | null = null;
let cache: { raw: string | null; value: Saved | null } = { raw: null, value: null };

function readSaved(): Saved | null {
	let raw: string | null;
	try {
		raw = localStorage.getItem(STORAGE_KEY);
	} catch {
		return fallback;
	}
	if (raw !== cache.raw) {
		let value: Saved | null = null;
		try {
			const saved = JSON.parse(raw ?? "null");
			if (saved && typeof saved.url === "string" && typeof saved.token === "string") value = { url: saved.url, token: saved.token };
			else if (saved && typeof saved.serverId === "string") value = { serverId: saved.serverId };
			else if (saved && saved.disconnected === true) value = { disconnected: true };
		} catch {}
		cache = { raw, value };
	}
	return cache.value;
}

function writeSaved(saved: Saved | null) {
	fallback = saved;
	try {
		if (saved) localStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
		else localStorage.removeItem(STORAGE_KEY);
	} catch {}
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	const onStorage = (event: StorageEvent) => {
		if (event.key === STORAGE_KEY) listener();
	};
	window.addEventListener("storage", onStorage);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("storage", onStorage);
	};
}

function describeError(error: unknown): string {
	return error instanceof Error ? error.message : "Could not reach your fold server.";
}

export function useFoldServer() {
	const saved = useSyncExternalStore(subscribe, readSaved, () => null);
	const { isLoaded, isSignedIn, orgId } = useAuth();
	const orgKey = isLoaded && isSignedIn && orgId ? orgId : null;
	const [org, setOrg] = useState<{ key: string; servers: OrgServer[]; isAdmin: boolean } | null>(null);
	const [ticket, setTicket] = useState<(TicketConnection & { serverId: string; orgKey: string }) | null>(null);
	const [info, setInfo] = useState<Awaited<ReturnType<typeof getServerInfo>> | null>(null);
	const [jobs, setJobs] = useState<Job[]>([]);
	const [status, setStatus] = useState("");
	const [checking, setChecking] = useState(false);

	const orgServers = org && org.key === orgKey ? org.servers : [];
	const orgServerId = saved && "serverId" in saved && orgKey ? saved.serverId : null;
	const orgServer = orgServers.find((server) => server.id === orgServerId) ?? null;
	const connection: ServerConnection | null =
		saved && "url" in saved
			? saved
			: ticket && ticket.serverId === orgServerId && ticket.orgKey === orgKey
				? ticket.connection
				: null;
	const connectionRef = useRef(connection);

	useEffect(() => {
		connectionRef.current = connection;
	}, [connection]);

	useEffect(() => {
		if (!orgKey) return;
		let live = true;
		listOrgServers().then((result) => {
			if (!live) return;
			if (!result.ok) {
				setStatus(result.message);
				return;
			}
			setOrg({ key: orgKey, servers: result.value.servers, isAdmin: result.value.isAdmin });
			const current = readSaved();
			const first = result.value.servers[0];
			const missing = current && "serverId" in current && !result.value.servers.some((server) => server.id === current.serverId);
			if ((current === null || missing) && first) writeSaved({ serverId: first.id });
			else if (missing) writeSaved(null);
		});
		return () => {
			live = false;
		};
	}, [orgKey]);

	useEffect(() => {
		if (!orgServerId || !orgKey) return;
		let live = true;
		let timer: ReturnType<typeof setTimeout> | undefined;
		const load = async () => {
			const result = await getServerTicket(orgServerId).catch(() => null);
			if (!live) return;
			if (!result?.ok) {
				setTicket(null);
				setStatus(result?.message ?? "Could not get access to your organization's server.");
				timer = setTimeout(load, TICKET_RETRY_MS);
				return;
			}
			setTicket({ ...result.value, serverId: orgServerId, orgKey });
			timer = setTimeout(load, Math.max(60_000, result.value.expiresAt - Date.now() - TICKET_MARGIN_MS));
		};
		load();
		return () => {
			live = false;
			clearTimeout(timer);
		};
	}, [orgServerId, orgKey]);

	const refresh = useCallback(async () => {
		const current = connectionRef.current;
		if (!current) return;
		try {
			const [nextInfo, nextJobs] = await Promise.all([getServerInfo(current), listJobs(current)]);
			if (connectionRef.current?.url !== current.url) return;
			setInfo(nextInfo);
			setJobs(nextJobs);
			setStatus("");
		} catch (error) {
			if (connectionRef.current?.url !== current.url) return;
			setInfo(null);
			setStatus(describeError(error));
		}
	}, []);

	useEffect(() => {
		if (!connection) return;
		const first = setTimeout(refresh, 0);
		const timer = setInterval(() => {
			if (document.visibilityState === "visible") refresh();
		}, POLL_MS);
		return () => {
			clearTimeout(first);
			clearInterval(timer);
		};
	}, [connection, refresh]);

	const connect = useCallback(async (link: string) => {
		const parsed = parseServerLink(link);
		if (!parsed.ok) {
			setStatus(parsed.message);
			return false;
		}
		setChecking(true);
		setStatus("");
		try {
			const [nextInfo, nextJobs] = await Promise.all([
				getServerInfo(parsed.connection),
				listJobs(parsed.connection),
			]);
			setInfo(nextInfo);
			setJobs(nextJobs);
			writeSaved(parsed.connection);
			return true;
		} catch (error) {
			setStatus(describeError(error));
			return false;
		} finally {
			setChecking(false);
		}
	}, []);

	const selectOrgServer = useCallback((serverId: string) => {
		setInfo(null);
		setJobs([]);
		setStatus("");
		writeSaved({ serverId });
	}, []);

	const disconnect = useCallback(() => {
		writeSaved(orgKey ? { disconnected: true } : null);
		setInfo(null);
		setJobs([]);
		setStatus("");
	}, [orgKey]);

	return {
		connection,
		info,
		jobs,
		status,
		checking,
		connect,
		disconnect,
		refresh,
		signedIn: isLoaded && !!isSignedIn,
		orgServers,
		orgServer,
		selectOrgServer,
	};
}

/** Everything the views get from {@link useFoldServer}. */
export type FoldServer = ReturnType<typeof useFoldServer>;
