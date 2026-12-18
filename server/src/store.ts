import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Job, JobChain, JobStructure } from "../../utils/fold-server-api";
import { LocalEngine } from "../../utils/models";
import { Constraint, PredictionOptions, TemplateInput } from "../../utils/types";

/** Fields a job store can change on a job. */
export type JobPatch = Partial<Omit<Job, "id" | "createdAt" | "position" | "owner" | "ownerScope" | "ownerName">>;

/** Extra optional inputs when creating a job. */
export type CreateJobExtras = Pick<Job, "owner" | "ownerScope" | "ownerName" | "af3Approval" | "screening"> & {
	/** Starting status: `screening` waits for the background screener, otherwise `queued`. */
	status?: "queued" | "screening";
	model?: LocalEngine;
	options?: PredictionOptions;
	constraints?: Constraint[];
	templates?: TemplateInput[];
};

/** Job statuses that retention may delete. */
const FINISHED_STATUSES: ReadonlySet<Job["status"]> = new Set(["done", "failed", "cancelled"]);

/** Options for opening a job store. */
export type JobStoreOptions = {
	/** Days a finished job and its files are kept before `purgeExpired` deletes them (disabled by default). */
	retentionDays?: number;
	maxQueued?: number;
	maxQueuedPerOwner?: number;
	/** Read jobs as stored on disk without rewriting running jobs or saving. */
	readOnly?: boolean;
};

/**
 * Keeps jobs in `jobs.json` and finished structures/bundles in `results/<id>.cif`
 * and `results/<id>.bundle.json` inside the data directory. Writes go through a
 * temporary file and a rename, so a crash never leaves a half-written `jobs.json`.
 */
export class JobStore {
	private jobs = new Map<string, Job>();
	private readonly file: string;
	private readonly results: string;
	private readonly readOnly: boolean;
	readonly retentionDays?: number;
	readonly maxQueued: number;
	readonly maxQueuedPerOwner: number;
	private reservations = new Map<string, number>();

	constructor(
		private readonly dir: string,
		options: JobStoreOptions = {},
	) {
		this.file = join(dir, "jobs.json");
		this.results = join(dir, "results");
		this.readOnly = options.readOnly ?? false;
		this.retentionDays = options.retentionDays;
		if (this.retentionDays !== undefined && (!Number.isSafeInteger(this.retentionDays) || this.retentionDays < 1)) throw new Error("Invalid retention period.");
		this.maxQueued = options.maxQueued ?? 100;
		this.maxQueuedPerOwner = options.maxQueuedPerOwner ?? 10;
		if (!this.readOnly) {
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			mkdirSync(this.results, { recursive: true, mode: 0o700 });
		}
		let saved: Job[] = [];
		try {
			const parsed: unknown = JSON.parse(readFileSync(this.file, "utf8"));
			if (Array.isArray(parsed)) saved = parsed;
		} catch {}
		for (const job of saved) {
			this.jobs.set(job.id, !this.readOnly && job.status === "running" ? { ...job, status: "queued", progress: undefined } : job);
		}
	}

	queueProblem(owner?: string, ownerScope?: Job["ownerScope"]): string | null {
		let total = 0;
		let owned = 0;
		for (const job of this.jobs.values()) {
			if (job.status !== "queued" && job.status !== "screening" && !this.reservations.has(job.id)) continue;
			total++;
			if (job.owner === owner && job.ownerScope === ownerScope) owned++;
		}
		if (total >= this.maxQueued) return "The server queue is full.";
		if (owned >= this.maxQueuedPerOwner) return "The per-owner queue limit has been reached.";
		return null;
	}

	reserveRequeue(id: string) {
		this.reservations.set(id, (this.reservations.get(id) ?? 0) + 1);
	}

	releaseRequeue(id: string) {
		const remaining = (this.reservations.get(id) ?? 1) - 1;
		if (remaining > 0) this.reservations.set(id, remaining);
		else this.reservations.delete(id);
	}

	list(): Job[] {
		const all = [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		const running = this.counts().running;
		const positions = new Map<string, number>();
		this.queue().forEach((job, idx) => positions.set(job.id, idx + running));
		return all.map((job) => (job.status === "queued" ? { ...job, position: positions.get(job.id) } : job));
	}

	get(id: string): Job | undefined {
		const job = this.jobs.get(id);
		return job && this.withPosition(job);
	}

	create(name: string, chains: JobChain[], extras: CreateJobExtras = {}): Job {
		this.assertWritable();
		const now = new Date().toISOString();
		const job: Job = {
			id: randomBytes(6).toString("hex"),
			name,
			status: extras.status ?? "queued",
			...(extras.model ? { model: extras.model } : {}),
			chains,
			...(extras.options ? { options: extras.options } : {}),
			...(extras.constraints ? { constraints: extras.constraints } : {}),
			...(extras.templates ? { templates: extras.templates } : {}),
			...(extras.owner ? { owner: extras.owner } : {}),
			...(extras.ownerScope ? { ownerScope: extras.ownerScope } : {}),
			...(extras.ownerName ? { ownerName: extras.ownerName } : {}),
			...(extras.af3Approval ? { af3Approval: extras.af3Approval } : {}),
			...(extras.screening ? { screening: extras.screening } : {}),
			createdAt: now,
			updatedAt: now,
		};
		this.jobs.set(job.id, job);
		this.commit(job.id, undefined);
		return this.withPosition(job);
	}

	update(id: string, patch: JobPatch): Job | undefined {
		this.assertWritable();
		const job = this.jobs.get(id);
		if (!job) return undefined;
		const next: Job = { ...job, ...patch, updatedAt: new Date().toISOString() };
		for (const key of Object.keys(next) as (keyof Job)[]) {
			if (next[key] === undefined) delete next[key];
		}
		this.jobs.set(id, next);
		this.commit(id, job);
		return this.withPosition(next);
	}

	/** Updates transient live progress in memory without rewriting `jobs.json` on every progress bar tick. */
	setProgress(id: string, progress: Job["progress"]) {
		const job = this.jobs.get(id);
		if (!job || job.status !== "running") return;
		if (progress) job.progress = progress;
		else delete job.progress;
	}

	delete(id: string): boolean {
		this.assertWritable();
		const job = this.jobs.get(id);
		if (!job) return false;
		this.jobs.delete(id);
		this.commit(id, job);
		this.removeFiles(id);
		return true;
	}

	purgeExpired(now = Date.now()): number {
		this.assertWritable();
		if (this.retentionDays === undefined) return 0;
		const cutoff = now - this.retentionDays * 86_400_000;
		const expired = [...this.jobs.values()].filter(
			(job) =>
				FINISHED_STATUSES.has(job.status) &&
				!this.reservations.has(job.id) &&
				Date.parse(job.finishedAt ?? job.updatedAt) <= cutoff,
		);
		if (expired.length === 0) return 0;
		for (const job of expired) this.jobs.delete(job.id);
		try {
			this.save();
		} catch (error) {
			for (const job of expired) this.jobs.set(job.id, job);
			throw error;
		}
		const failed = expired.filter((job) => {
			try {
				this.removeFiles(job.id);
				return false;
			} catch {
				return true;
			}
		});
		if (failed.length > 0) throw new Error(`Could not remove the files of ${failed.length} expired ${failed.length === 1 ? "job" : "jobs"}.`);
		return expired.length;
	}

	private removeFiles(id: string) {
		if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error("Invalid stored job ID.");
		rmSync(this.resultPath(id), { force: true });
		rmSync(this.bundlePath(id), { force: true });
		rmSync(`${this.bundlePath(id)}.tmp`, { force: true });
		rmSync(join(this.dir, "work", id), { recursive: true, force: true });
	}

	nextQueued(): Job | undefined {
		return this.queue()[0];
	}

	nextScreening(): Job | undefined {
		return [...this.jobs.values()]
			.filter((job) => job.status === "screening")
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
	}

	counts(): { queued: number; running: number } {
		const all = [...this.jobs.values()];
		return {
			queued: all.filter((job) => job.status === "queued" || job.status === "screening").length,
			running: all.filter((job) => job.status === "running").length,
		};
	}

	writeResult(id: string, text: string) {
		this.assertWritable();
		writeFileSync(this.resultPath(id), text);
	}

	writeBundle(id: string, bundle: JobStructure) {
		this.assertWritable();
		writeFileSync(this.resultPath(id), bundle.text);
		const temp = `${this.bundlePath(id)}.tmp`;
		writeFileSync(temp, JSON.stringify(bundle));
		renameSync(temp, this.bundlePath(id));
	}

	readResult(id: string): string | undefined {
		try {
			return readFileSync(this.resultPath(id), "utf8");
		} catch {
			return undefined;
		}
	}

	readBundle(id: string): JobStructure | undefined {
		try {
			return JSON.parse(readFileSync(this.bundlePath(id), "utf8")) as JobStructure;
		} catch {
			const text = this.readResult(id);
			if (text === undefined) return undefined;
			return { text, format: "cif" };
		}
	}

	private commit(id: string, previous: Job | undefined) {
		try {
			this.save();
		} catch (error) {
			if (previous) this.jobs.set(id, previous);
			else this.jobs.delete(id);
			throw error;
		}
	}

	private assertWritable() {
		if (this.readOnly) throw new Error("job store is read-only");
	}

	private resultPath(id: string) {
		return join(this.results, `${id}.cif`);
	}

	private bundlePath(id: string) {
		return join(this.results, `${id}.bundle.json`);
	}

	private queue(): Job[] {
		return [...this.jobs.values()]
			.filter((job) => job.status === "queued")
			.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}

	private withPosition(job: Job): Job {
		if (job.status !== "queued") return job;
		const running = this.counts().running;
		return { ...job, position: this.queue().findIndex((queued) => queued.id === job.id) + running };
	}

	private save() {
		const temp = `${this.file}.tmp`;
		writeFileSync(temp, JSON.stringify([...this.jobs.values()], null, "\t"));
		renameSync(temp, this.file);
	}
}
