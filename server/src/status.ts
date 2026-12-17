import { Job, JobStatus, JobSummary, ServerMsaMode, jobResidues } from "../../utils/fold-server-api";
import type { LocalEngine } from "../../utils/models";
import type { JobProgress } from "../../utils/types";
import type { EngineAvailability } from "./engines";
import type { LogLine } from "./log";
import type { SystemStats } from "./system";
import type { AuditSummary } from "./audit";
import type { Channel, Emergency, UpdateCheck } from "./update";

/** One job as the admin status shows it, without its sequences. */
export type StatusJob = {
	/** Job ID. */
	id: string;
	/** Job name. */
	name: string;
	/** Current status. */
	status: JobStatus;
	/** Local prediction engine for this job. */
	model?: LocalEngine;
	/** Jobs ahead of it, for queued jobs. */
	position?: number;
	/** Number of chains. */
	chains: number;
	/** Total polymer residues. */
	residues: number;
	/** Optional owner tag (multi-user mode). */
	owner?: string;
	/** Display label separate from the owner ID. */
	ownerName?: string;
	/** Live progress stage when running. */
	progress?: JobProgress;
	/** Compact confidence summary when done. */
	summary?: JobSummary;
	/** When it was created. */
	createdAt: string;
	/** When the current or last run started. */
	startedAt?: string;
	/** When the last run finished. */
	finishedAt?: string;
	/** Why the last run failed. */
	error?: string;
};

/** Everything `GET /api/admin/status` returns, which the site's settings page shows to organization admins. */
export type ServerStatus = {
	/** Running version. */
	version: string;
	/** When the server started, as an ISO timestamp. */
	startedAt: string;
	/** Where jobs and the token live. */
	dataDir: string;
	/** Address the API listens on. */
	apiAddress: string;
	/** How Boltz is run. */
	boltz: {
		/** The command. */
		command: string;
		/** Whether the command was found. */
		found: boolean;
		/** CPU or GPU. */
		accelerator: "cpu" | "gpu";
		/** Whether an MSA server is enabled by default. */
		msaServer: boolean;
		/** MSA privacy mode (`none`, `local`, or `public-colabfold`). */
		msaMode?: ServerMsaMode;
		/** Number of concurrent worker slots. */
		workers?: number;
		/** Configured GPU device IDs. */
		gpus?: string[];
		/** Most RAM one job may use, or null when there is no limit. */
		memoryLimit: string | null;
	};
	/** Availability of every supported local engine. */
	engines?: Record<LocalEngine, EngineAvailability>;
	/** CPU, RAM and swap use of the machine. */
	system: SystemStats;
	/** Jobs, newest first. */
	jobs: StatusJob[];
	/** Recent log lines, oldest first. */
	log: LogLine[];
	/** Whether this binary can update itself. */
	canUpdate: boolean;
	/** Update channel the server follows. */
	channel: Channel;
	/** What the last update check found, with the update notice of every newer release, or null before the first check. */
	available: UpdateCheck | null;
	/** Whether the server installs emergency releases by itself. */
	emergencyUpdates: boolean;
	/** The update in progress or last tried, or null when none has been started. */
	update: UpdateStatus | null;
	/** The screening refusal log, absent on servers older than the log. */
	audit?: AuditSummary;
};

/** Where an update has got to. */
export type UpdateStatus = {
	phase: "installing" | "waiting" | "restarting" | "manual" | "failed";
	version: string;
	waitingFor?: string | null;
	command?: string;
	error?: string;
	emergency?: Emergency;
};

/** What the admin API needs from the running server. */
export type AdminOptions = {
	/** Reads the current status. */
	status: () => ServerStatus;
	/** Looks for a newer release on the server's channel. */
	checkUpdate: () => Promise<UpdateCheck>;
	/** Starts installing the newest release, then restarts. */
	update: () => Promise<{ version: string }>;
};

/**
 * Turns a job into the summary the admin status shows (omitting raw sequences).
 * @param job The stored job.
 * @returns Its summary.
 */
export function toStatusJob(job: Job): StatusJob {
	return {
		id: job.id,
		name: job.name,
		status: job.status,
		...(job.model ? { model: job.model } : {}),
		position: job.position,
		chains: job.chains.length,
		residues: jobResidues(job),
		...(job.owner ? { owner: job.owner } : {}),
		...(job.ownerName ? { ownerName: job.ownerName } : {}),
		...(job.progress ? { progress: job.progress } : {}),
		...(job.summary ? { summary: job.summary } : {}),
		createdAt: job.createdAt,
		startedAt: job.startedAt,
		finishedAt: job.finishedAt,
		error: job.error,
	};
}
