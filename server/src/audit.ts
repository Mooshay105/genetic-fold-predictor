import { appendFileSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ScreeningDecision, ScreeningKind } from "../../utils/biosecurity";
import type { Job } from "../../utils/fold-server-api";

/** File in the data directory that holds the screening refusal log, one JSON object per line. */
export const AUDIT_FILE = "audit.jsonl";

/** Most entries `list` returns. */
export const AUDIT_LIST_LIMIT = 200;

/** Why a job was not queued: the screen refused it, or the provider could not give an answer. */
export type AuditOutcome = "refused" | "unavailable";

/** One refused job. It holds metadata only, never sequences, job names or the provider's message. */
export type AuditEntry = {
	/** When the job was refused, as an ISO timestamp. */
	at: string;
	/** Whether the job would fold or design. */
	kind: ScreeningKind;
	/** The screening outcome. */
	outcome: AuditOutcome;
	/** Provider that refused or failed, absent when none is configured. */
	provider?: string;
	/** Who asked: a Clerk user ID, a per-user token name, or `cli` for local commands. */
	requester?: string;
	/** Owner scope of the request, such as `clerk:org_...` or `local`. */
	scope?: string;
	/** The job, when an existing job was edited or retried. */
	jobId?: string;
};

/** What the admin status shows about the refusal log. */
export type AuditSummary = {
	/** Whether refusals are being recorded. */
	enabled: boolean;
	/** Days an entry is kept. */
	retentionDays: number;
	/** Recent entries, newest first. */
	entries: AuditEntry[];
};

/** Options for `AuditLog`. */
export type AuditLogOptions = {
	/** Whether to record refusals; on unless an admin turned it off. */
	enabled?: boolean;
	/** Days to keep an entry, matching job retention by default. */
	retentionDays?: number;
	/** Called after an admin turns the log on or off, so the choice can be saved. */
	onToggle?: (enabled: boolean) => void;
};

function isEntry(value: unknown): value is AuditEntry {
	const entry = value as Partial<AuditEntry> | null;
	return typeof entry?.at === "string" && (entry.outcome === "refused" || entry.outcome === "unavailable") && (entry.kind === "fold" || entry.kind === "design");
}

/**
 * The screening refusal log kept in `audit.jsonl`. Every method is safe to call when the file is missing or partly corrupt.
 */
export class AuditLog {
	private readonly file: string;
	private on: boolean;
	readonly retentionDays: number;
	private readonly onToggle?: (enabled: boolean) => void;

	/**
	 * Opens the log in a data directory.
	 * @param dir The data directory.
	 * @param options Whether it is on, how long entries are kept and how to save a toggle.
	 */
	constructor(dir: string, options: AuditLogOptions = {}) {
		this.file = join(dir, AUDIT_FILE);
		this.on = options.enabled ?? true;
		this.retentionDays = options.retentionDays ?? 30;
		this.onToggle = options.onToggle;
	}

	/** Whether refusals are recorded. */
	get enabled(): boolean {
		return this.on;
	}

	/**
	 * Turns recording on or off and reports the choice to `onToggle`. Existing entries stay until they expire.
	 * @param enabled The new setting.
	 */
	setEnabled(enabled: boolean) {
		this.on = enabled;
		this.onToggle?.(enabled);
	}

	/**
	 * Appends one refusal when the log is on. Only the listed metadata fields are written.
	 * @param entry The refusal.
	 */
	record(entry: AuditEntry) {
		if (!this.on) return;
		const line: AuditEntry = {
			at: entry.at,
			kind: entry.kind,
			outcome: entry.outcome,
			...(entry.provider ? { provider: entry.provider } : {}),
			...(entry.requester ? { requester: entry.requester } : {}),
			...(entry.scope ? { scope: entry.scope } : {}),
			...(entry.jobId ? { jobId: entry.jobId } : {}),
		};
		appendFileSync(this.file, JSON.stringify(line) + "\n", { mode: 0o600 });
	}

	private read(): AuditEntry[] {
		if (!existsSync(this.file)) return [];
		return readFileSync(this.file, "utf8")
			.split("\n")
			.flatMap((text) => {
				if (!text.trim()) return [];
				try {
					const value: unknown = JSON.parse(text);
					return isEntry(value) ? [value] : [];
				} catch {
					return [];
				}
			});
	}

	/**
	 * Lists recent entries.
	 * @param limit Most entries to return.
	 * @returns Entries, newest first.
	 */
	list(limit = AUDIT_LIST_LIMIT): AuditEntry[] {
		return this.read().reverse().slice(0, limit);
	}

	/**
	 * Builds what the admin status shows.
	 * @returns Whether the log is on, its retention and recent entries.
	 */
	summary(): AuditSummary {
		return { enabled: this.on, retentionDays: this.retentionDays, entries: this.list() };
	}

	/**
	 * Deletes entries older than the retention period, and unreadable lines.
	 * @param now The current time in milliseconds.
	 * @returns How many lines were removed.
	 */
	purgeExpired(now = Date.now()): number {
		if (!existsSync(this.file)) return 0;
		const lines = readFileSync(this.file, "utf8").split("\n").filter((text) => text.trim());
		const cutoff = now - this.retentionDays * 86_400_000;
		const keep = this.read().filter((entry) => Date.parse(entry.at) >= cutoff);
		const removed = lines.length - keep.length;
		if (removed === 0) return 0;
		const temp = `${this.file}.tmp`;
		writeFileSync(temp, keep.map((entry) => JSON.stringify(entry) + "\n").join(""), { mode: 0o600 });
		renameSync(temp, this.file);
		return removed;
	}
}

/**
 * Converts an allowed screening decision into the clearance record stored on a job.
 */
export function toScreeningClearance(
	decision: Extract<ScreeningDecision, { allowed: true }>,
	at = new Date().toISOString(),
): NonNullable<Job["screening"]> {
	return {
		provider: decision.provider,
		...(decision.reference ? { reference: decision.reference } : {}),
		...(decision.note ? { note: decision.note } : {}),
		at,
	};
}

/**
 * Records a fold screening refusal or outage in the audit log, ignoring write failures.
 */
export function recordScreeningRefusal(
	audit: AuditLog | undefined,
	decision: Extract<ScreeningDecision, { allowed: false }>,
	context: { requester?: string; scope?: string; jobId?: string; at?: string },
) {
	try {
		audit?.record({
			at: context.at ?? new Date().toISOString(),
			kind: "fold",
			outcome: decision.unavailable ? "unavailable" : "refused",
			provider: decision.provider,
			requester: context.requester,
			scope: context.scope,
			jobId: context.jobId,
		});
	} catch {}
}
