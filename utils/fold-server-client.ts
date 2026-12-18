import {
	CreateJobRequest,
	Job,
	JobStructure,
	ServerConnection,
	ServerInfo,
	UpdateJobRequest,
} from "./fold-server-api";
import type { AuditSummary } from "../server/src/audit";
import type { ServerStatus } from "../server/src/status";
import type { UpdateCheck } from "../server/src/update";

/** An error from a fold server, with the HTTP status (0 when unreachable). */
export class FoldServerError extends Error {
	/** HTTP status, or 0 when the server could not be reached. */
	status: number;

	constructor(status: number, message: string) {
		super(message);
		this.status = status;
	}
}

/**
 * Calls a fold server's API from the browser.
 * @param connection The server and token.
 * @param path The API path, starting with `/api/`.
 * @param init Request method and JSON body.
 * @returns The parsed JSON response, or undefined for an empty one.
 * @throws FoldServerError when the server is unreachable or answers with an error.
 */
export async function serverRequest<T>(
	connection: ServerConnection,
	path: string,
	init: { method?: string; body?: unknown } = {},
): Promise<T> {
	let response: Response;
	try {
		response = await fetch(`${connection.url}${path}`, {
			method: init.method ?? "GET",
			headers: {
				Authorization: `Bearer ${connection.token}`,
				...(init.body === undefined ? {} : { "Content-Type": "application/json" }),
			},
			body: init.body === undefined ? undefined : JSON.stringify(init.body),
		});
	} catch {
		throw new FoldServerError(
			0,
			"Could not reach your fold server. Check that it is running and the link is right. If it opens in a new tab but not here, allow this site to access local network devices in your browser's site permissions.",
		);
	}
	const text = await response.text();
	if (!response.ok) {
		let message = text.trim();
		try {
			message = JSON.parse(text).error ?? message;
		} catch {}
		if (response.status === 401) message = "Your fold server rejected the token or ticket. Reconnect to it, or ask an organization admin to add its current link.";
		throw new FoldServerError(response.status, message || `Your fold server returned HTTP ${response.status}.`);
	}
	return (text === "" ? undefined : JSON.parse(text)) as T;
}

/**
 * Fetches a fold server's version, worker info, MSA privacy posture, and queue size, which also checks the token.
 * Single-engine releases only reported `engine`. Worker counts arrived with the cancel and retry endpoints.
 * @param connection The server and token.
 * @returns Server information with the available engines and job controls for this release.
 */
export async function getServerInfo(connection: ServerConnection) {
	const { msaHost, ...info } = await serverRequest<ServerInfo>(connection, "/api/info");
	const safeHost = typeof msaHost === "string" && msaHost.length <= 255 && /^(?:[A-Za-z0-9.-]+|\[[0-9A-Fa-f:.]+\])(?::\d{1,5})?$/.test(msaHost);
	return {
		...info,
		...(safeHost ? { msaHost } : {}),
		engines: info.engines ?? [info.engine],
		supportsCancelAndRetry: info.workers !== undefined,
	};
}

/**
 * Lists every job on a fold server, newest first.
 */
export async function listJobs(connection: ServerConnection): Promise<Job[]> {
	return (await serverRequest<{ jobs: Job[] }>(connection, "/api/jobs")).jobs;
}

/**
 * Adds a job to a fold server's queue.
 */
export function createJob(connection: ServerConnection, request: CreateJobRequest): Promise<Job> {
	return serverRequest<Job>(connection, "/api/jobs", { method: "POST", body: request });
}

/**
 * Edits a job that has not been predicted yet.
 */
export function updateJob(connection: ServerConnection, id: string, request: UpdateJobRequest): Promise<Job> {
	return serverRequest<Job>(connection, `/api/jobs/${encodeURIComponent(id)}`, { method: "PATCH", body: request });
}

/**
 * Deletes a job, stopping it if it is running.
 */
export async function deleteJob(connection: ServerConnection, id: string): Promise<void> {
	await serverRequest<void>(connection, `/api/jobs/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/**
 * Cancels a queued or running job without deleting its record.
 */
export function cancelJob(connection: ServerConnection, id: string): Promise<Job> {
	return serverRequest<Job>(connection, `/api/jobs/${encodeURIComponent(id)}/cancel`, { method: "POST" });
}

/**
 * Requeues a failed or cancelled job with one click.
 */
export function retryJob(connection: ServerConnection, id: string): Promise<Job> {
	return serverRequest<Job>(connection, `/api/jobs/${encodeURIComponent(id)}/retry`, { method: "POST" });
}

/**
 * Downloads the predicted structure, ensemble models, confidence metrics, and provenance of a finished job.
 */
export function getJobStructure(connection: ServerConnection, id: string): Promise<JobStructure> {
	return serverRequest<JobStructure>(connection, `/api/jobs/${encodeURIComponent(id)}/structure`);
}

/**
 * Downloads the complete reproducibility `.zip` archive for a finished job.
 */
export async function downloadJobArchive(connection: ServerConnection, id: string): Promise<Blob> {
	let response: Response;
	try {
		response = await fetch(`${connection.url}/api/jobs/${encodeURIComponent(id)}/archive`, {
			headers: { Authorization: `Bearer ${connection.token}` },
		});
	} catch {
		throw new FoldServerError(0, "Could not reach your fold server to download the archive.");
	}
	if (!response.ok) {
		throw new FoldServerError(response.status, `Could not download archive (HTTP ${response.status}).`);
	}
	return response.blob();
}

/**
 * Reads a fold server's version, machine load, jobs, log and update state. Only admins may call it.
 */
export function getServerStatus(connection: ServerConnection): Promise<ServerStatus> {
	return serverRequest<ServerStatus>(connection, "/api/admin/status");
}

/**
 * Asks a fold server to look for a newer release on its update channel. Only admins may call it.
 */
export function checkServerUpdate(connection: ServerConnection): Promise<UpdateCheck> {
	return serverRequest<UpdateCheck>(connection, "/api/admin/update/check", { method: "POST" });
}

/**
 * Tells a fold server to install its newest release and restart. Only admins may call it.
 * @returns The version being installed.
 */
export function startServerUpdate(connection: ServerConnection): Promise<{ version: string }> {
	return serverRequest<{ version: string }>(connection, "/api/admin/update", { method: "POST" });
}

/**
 * Turns a fold server's screening refusal log on or off. Only admins may call it, and only servers whose status has `audit`.
 * @param connection The server's URL and admin ticket.
 * @param enabled Whether to record refusals.
 * @returns The log's new state and recent entries.
 */
export function setServerAudit(connection: ServerConnection, enabled: boolean): Promise<AuditSummary> {
	return serverRequest<AuditSummary>(connection, "/api/admin/audit", { method: "POST", body: { enabled } });
}
