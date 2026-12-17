"use client";

import { useAuth } from "@clerk/nextjs";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Job, ServerConnection, parseServerLink } from "@/utils/fold-server-api";
import { getServerInfo, listJobs } from "@/utils/fold-server-client";
import { TicketConnection, getServerTicket, listOrgServers } from "@/utils/org-server-actions";
import { OrgServer } from "@/utils/org-servers";
import { SERVER_SELECTION_KEY, serverSelection } from "@/utils/server-selection";

const POLL_MS = 15_000;
const TICKET_MARGIN_MS = 60_000;
const TICKET_RETRY_MS = 60_000;

const listeners = new Set<() => void>();
const selection = serverSelection(() => localStorage);
const readSaved = selection.read;

function writeSaved(saved: ReturnType<typeof readSaved>) {
	selection.write(saved);
	for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	const onStorage = (event: StorageEvent) => {
		if (event.key !== SERVER_SELECTION_KEY && event.key !== null) return;
		selection.invalidate();
		listener();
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
	const { isLoaded, isSignedIn, userId, orgId, orgRole } = useAuth();
	const orgKey = isLoaded && isSignedIn && orgId ? JSON.stringify([userId, orgId, orgRole]) : null;
	const [org, setOrg] = useState<{ key: string; servers: OrgServer[]; isAdmin: boolean } | null>(null);
	const [ticket, setTicket] = useState<(TicketConnection & { serverId: string; orgKey: string }) | null>(null);
	const [snapshot, setSnapshot] = useState<{
		connection: ServerConnection;
		info: Awaited<ReturnType<typeof getServerInfo>>;
		jobs: Job[];
	} | null>(null);
	const [status, setStatus] = useState("");
	const [checking, setChecking] = useState(false);

	const orgServers = org && org.key === orgKey ? org.servers : [];
	const orgServerId = saved && "serverId" in saved && orgKey ? saved.serverId : null;
	const orgServer = orgServers.find((server) => server.id === orgServerId) ?? null;
	const connection: ServerConnection | null =
		saved && "connection" in saved && saved.userId === userId
			? saved.connection
			: ticket && ticket.serverId === orgServerId && ticket.orgKey === orgKey
				? ticket.connection
				: null;
	const connectionRef = useRef(connection);

	useEffect(() => {
		connectionRef.current = connection;
		if (isLoaded && saved && "connection" in saved && saved.userId !== userId && readSaved() === saved) {
			writeSaved({ disconnected: true });
		}
	}, [connection, isLoaded, saved, userId]);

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
			if (connectionRef.current !== current) return;
			setSnapshot({ connection: current, info: nextInfo, jobs: nextJobs });
			setStatus("");
		} catch (error) {
			if (connectionRef.current !== current) return;
			setSnapshot(null);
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
		if (!userId) return false;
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
			setSnapshot({ connection: parsed.connection, info: nextInfo, jobs: nextJobs });
			writeSaved({ connection: parsed.connection, userId });
			return true;
		} catch (error) {
			setStatus(describeError(error));
			return false;
		} finally {
			setChecking(false);
		}
	}, [userId]);

	const selectOrgServer = useCallback((serverId: string) => {
		setSnapshot(null);
		setStatus("");
		writeSaved({ serverId });
	}, []);

	const disconnect = useCallback(() => {
		writeSaved(orgKey ? { disconnected: true } : null);
		setSnapshot(null);
		setStatus("");
	}, [orgKey]);

	const active = snapshot && snapshot.connection.url === connection?.url && snapshot.connection.token === connection.token
		? snapshot
		: null;

	return {
		connection,
		info: active?.info ?? null,
		jobs: active?.jobs ?? [],
		status,
		checking,
		connect,
		disconnect,
		refresh,
		signedIn: isLoaded && !!isSignedIn,
		orgServerId,
		orgServers,
		orgServer,
		selectOrgServer,
	};
}

/** Everything the views get from {@link useFoldServer}. */
export type FoldServer = ReturnType<typeof useFoldServer>;
