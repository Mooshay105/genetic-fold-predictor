import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Job, JobChain } from "../../utils/fold-server-api";

/** Fields a job store can change on a job. */
export type JobPatch = Partial<Omit<Job, "id" | "createdAt" | "position">>;

/** Options for opening a job store. */
export type JobStoreOptions = {
	/** Read jobs as stored on disk without rewriting running jobs or saving. */
	readOnly?: boolean;
};

/**
 * Keeps jobs in `jobs.json` and finished structures in `results/<id>.cif`
 * inside the data directory. Writes go through a temporary file and a rename,
 * so a crash never leaves a half-written `jobs.json`.
 */
export class JobStore {
	private jobs = new Map<string, Job>();
	private readonly file: string;
	private readonly results: string;
	private readonly readOnly: boolean;

	constructor(
		private readonly dir: string,
		options: JobStoreOptions = {},
	) {
		this.file = join(dir, "jobs.json");
		this.results = join(dir, "results");
		this.readOnly = options.readOnly ?? false;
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
			this.jobs.set(job.id, !this.readOnly && job.status === "running" ? { ...job, status: "queued" } : job);
		}
	}

	list(): Job[] {
		const all = [...this.jobs.values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
		return all.map((job) => this.withPosition(job));
	}

	get(id: string): Job | undefined {
		const job = this.jobs.get(id);
		return job && this.withPosition(job);
	}

	create(name: string, chains: JobChain[]): Job {
		this.assertWritable();
		const now = new Date().toISOString();
		const job: Job = {
			id: randomBytes(6).toString("hex"),
			name,
			status: "queued",
			chains,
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

	delete(id: string): boolean {
		this.assertWritable();
		const job = this.jobs.get(id);
		if (!job) return false;
		this.jobs.delete(id);
		this.commit(id, job);
		rmSync(this.resultPath(id), { force: true });
		return true;
	}

	nextQueued(): Job | undefined {
		return this.queue()[0];
	}

	counts(): { queued: number; running: number } {
		const all = [...this.jobs.values()];
		return {
			queued: all.filter((job) => job.status === "queued").length,
			running: all.filter((job) => job.status === "running").length,
		};
	}

	writeResult(id: string, text: string) {
		this.assertWritable();
		writeFileSync(this.resultPath(id), text);
	}

	readResult(id: string): string | undefined {
		try {
			return readFileSync(this.resultPath(id), "utf8");
		} catch {
			return undefined;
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
