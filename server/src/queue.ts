import { validScreeningProviderName } from "../../utils/biosecurity";
import { AF3_WARNING, LocalEngine } from "../../utils/models";
import { workDisabled } from "../../utils/features";
import { JobStructure, JobSummary, serverMsaProblem, wantsMsaServer } from "../../utils/fold-server-api";
import { ConfidenceMetrics, RunProvenance } from "../../utils/types";
import { BoltzRunResult, Runner } from "./boltz";
import { errorText } from "./log";
import { JobStore } from "./store";

/** Error for a job that was queued without a screening record, such as one queued before screening existed. */
export const UNSCREENED_JOB = "This job lacks clearance under the current screening policy. Retry it to screen it and queue it again.";

/** How long to wait before trying to start a job again after its status could not be saved, in milliseconds. */
const START_RETRY_MS = 30_000;

/** Extra options for configuring `JobQueue` concurrency and GPU slots. */
export type JobQueueOptions = {
	/** Retry delay when saving running status fails, in ms. */
	retryMs?: number;
	/** Worker slots; each entry is an optional GPU device ID (`CUDA_VISIBLE_DEVICES`) or `undefined`. Defaults to 1 worker. */
	workers?: (string | undefined)[];
	/** Default server MSA mode recorded in provenance. */
	defaultMsaServer?: boolean;
	/** fold-server version recorded in provenance. */
	serverVersion?: string;
	/** Package pin of each model's managed engine install, recorded in provenance. */
	enginePackages?: Partial<Record<LocalEngine, string>>;
	/** Only a clearance from this provider permits dispatch. Missing providers block all jobs. */
	requiredProvider?: string;
	maxJobMinutes?: number;
};

type RunningJob = {
	id: string;
	slot: number;
	gpuDevice?: string;
	controller: AbortController;
	done: Promise<void>;
};

function toSummary(confidence?: ConfidenceMetrics, modelCount?: number): JobSummary | undefined {
	if (!confidence && !modelCount) return undefined;
	const summary: JobSummary = {};
	if (confidence?.complexPlddt !== undefined) summary.meanPlddt = confidence.complexPlddt;
	if (confidence?.ptm !== undefined) summary.ptm = confidence.ptm;
	if (confidence?.iptm !== undefined) summary.iptm = confidence.iptm;
	if (confidence?.ligandIptm !== undefined) summary.ligandIptm = confidence.ligandIptm;
	if (confidence?.confidenceScore !== undefined) summary.confidenceScore = confidence.confidenceScore;
	if (confidence?.affinity?.predValue !== undefined) summary.affinityPred = confidence.affinity.predValue;
	if (confidence?.affinity?.probabilityBinary !== undefined) summary.binderProb = confidence.affinity.probabilityBinary;
	if (modelCount !== undefined && modelCount > 0) summary.modelCount = modelCount;
	return Object.keys(summary).length > 0 ? summary : undefined;
}

/**
 * Runs queued jobs oldest-first across one or more worker slots (e.g. multi-GPU).
 * Call `wake` after adding or requeueing a job, and `stop` before editing,
 * cancelling, or deleting a running job.
 * `finishCurrent` lets running jobs finish and starts nothing after them;
 * `close` stops all running jobs and puts them back in the queue.
 */
export class JobQueue {
	private active = new Map<string, RunningJob>();
	private occupiedSlots = new Set<number>();
	private closed = false;
	private readonly retryMs: number;
	private readonly workers: (string | undefined)[];
	private readonly defaultMsaServer: boolean;
	private readonly serverVersion: string | undefined;
	private readonly enginePackages: Partial<Record<LocalEngine, string>>;
	private readonly requiredProvider?: string;
	readonly maxJobMinutes: number;

	constructor(
		private readonly store: JobStore,
		private readonly runner: Runner,
		private readonly log: (message: string) => void = () => {},
		retryOrOptions: number | JobQueueOptions = START_RETRY_MS,
	) {
		this.maxJobMinutes = typeof retryOrOptions === "number" ? 120 : retryOrOptions.maxJobMinutes ?? 120;
		this.serverVersion = typeof retryOrOptions === "number" ? undefined : retryOrOptions.serverVersion;
		this.enginePackages = typeof retryOrOptions === "number" ? {} : retryOrOptions.enginePackages ?? {};
		this.requiredProvider = typeof retryOrOptions === "number" ? undefined : retryOrOptions.requiredProvider;
		if (typeof retryOrOptions === "number") {
			this.retryMs = retryOrOptions;
			this.workers = [undefined];
			this.defaultMsaServer = false;
		} else {
			this.retryMs = retryOrOptions.retryMs ?? START_RETRY_MS;
			this.workers = retryOrOptions.workers && retryOrOptions.workers.length > 0 ? retryOrOptions.workers : [undefined];
			this.defaultMsaServer = retryOrOptions.defaultMsaServer ?? false;
		}
	}

	/** Number of concurrent worker slots configured. */
	workerCount(): number {
		return this.workers.length;
	}

	wake() {
		if (this.closed || workDisabled()) return;
		while (this.occupiedSlots.size < this.workers.length) {
			const slot = this.workers.findIndex((_, idx) => !this.occupiedSlots.has(idx));
			if (slot === -1) break;
			const job = this.store.nextQueued();
			if (!job) break;
			const startedAt = new Date().toISOString();
			const controller = new AbortController();
			try {
				if (job.model === "alphafold3" && (!job.ownerScope?.startsWith("clerk:") || job.af3Approval !== job.ownerScope)) {
					this.store.update(job.id, { status: "failed", error: AF3_WARNING, finishedAt: new Date().toISOString() });
					continue;
				}
				if (!validScreeningProviderName(this.requiredProvider) || job.screening?.provider !== this.requiredProvider || !Number.isFinite(Date.parse(job.screening.at))) {
					this.store.update(job.id, { status: "failed", error: UNSCREENED_JOB, finishedAt: new Date().toISOString() });
					continue;
				}
				if (job.options?.msaMode === "server") {
					const error = serverMsaProblem(job.model ?? "boltz2", this.defaultMsaServer ? "local" : "none");
					if (error) {
						this.store.update(job.id, { status: "failed", error, finishedAt: new Date().toISOString() });
						continue;
					}
				}
				this.store.update(job.id, {
					status: "running",
					startedAt,
					error: undefined,
					finishedAt: undefined,
					progress: undefined,
				});
			} catch {
				this.log(`job ${job.id} failed to start; trying again in ${Math.round(this.retryMs / 1000)} s`);
				setTimeout(() => this.wake(), this.retryMs).unref?.();
				return;
			}
			const gpuDevice = this.workers[slot];
			const gpuTag = gpuDevice !== undefined ? ` on GPU ${gpuDevice}` : "";
			this.log(`job ${job.id} started${gpuTag}`);
			this.occupiedSlots.add(slot);

			const startedMs = Date.now();
			const timeout = setTimeout(() => {
				if (controller.signal.aborted) return;
				controller.abort();
				try {
					this.store.update(job.id, {
						status: "failed",
						error: "Job exceeded the configured time limit of " + this.maxJobMinutes + " minutes.",
						finishedAt: new Date().toISOString(),
						progress: undefined,
					});
				} catch {
					this.log("Could not save timed-out job " + job.id);
				}
			}, this.maxJobMinutes * 60_000);
			timeout.unref();
			const done = this.runner(job.id, job.chains, controller.signal, {
				model: job.model,
				options: job.options,
				constraints: job.constraints,
				templates: job.templates,
				gpuDevice,
				onProgress: (progress) => this.store.setProgress(job.id, progress),
			})
				.then((output) => {
					if (controller.signal.aborted || !this.store.get(job.id)) return;
					const finishedAt = new Date().toISOString();
					if (typeof output === "string") {
						this.store.writeResult(job.id, output);
						this.store.update(job.id, { status: "done", finishedAt, progress: undefined });
					} else {
						const runResult: BoltzRunResult = output;
						const jobModel = job.model ?? "boltz2";
						const format = runResult.format ?? runResult.models[0]?.format ?? "cif";
						const hasCustomMsa = job.chains.some((c) => c.type === "protein" && Boolean(c.customMsa));
						const usedServerMsa = wantsMsaServer(job.options?.msaMode, this.defaultMsaServer, jobModel);
						const provenance: RunProvenance = {
							model: jobModel,
							backend: "fold-server",
							...(runResult.engineVersion ? { engineVersion: runResult.engineVersion } : {}),
							...(this.serverVersion ? { serverVersion: this.serverVersion } : {}),
							...(this.enginePackages[jobModel] ? { enginePackage: this.enginePackages[jobModel] } : {}),
							...(runResult.modelRevision ? { modelRevision: runResult.modelRevision } : {}),
							...(runResult.weightsSha256 ? { weightsSha256: runResult.weightsSha256 } : {}),
							timestamp: finishedAt,
							durationMs: Date.now() - startedMs,
							msaMode: usedServerMsa ? "server" : hasCustomMsa ? "custom" : "single",
							...(job.options ? { options: job.options } : {}),
							...(runResult.yaml ? { yaml: runResult.yaml } : {}),
						};
						const topConfidence = runResult.confidence ?? runResult.models[0]?.confidence;
						const bundle: JobStructure = {
							text: runResult.text,
							format,
							models: runResult.models,
							...(topConfidence ? { confidence: topConfidence } : {}),
							...(runResult.yaml ? { yaml: runResult.yaml } : {}),
							provenance,
						};
						this.store.writeBundle(job.id, bundle);
						this.store.update(job.id, {
							status: "done",
							finishedAt,
							progress: undefined,
							summary: toSummary(topConfidence, runResult.models.length),
						});
					}
					this.log(`job ${job.id} done`);
				})
				.catch((error: unknown) => {
					if (controller.signal.aborted) return;
					const message = errorText(error);
					try {
						this.store.update(job.id, {
							status: "failed",
							finishedAt: new Date().toISOString(),
							error: message,
							progress: undefined,
						});
					} catch {
						this.log(`job ${job.id} failed to save error`);
					}
					this.log(`job ${job.id} failed`);
				});

			const entry: RunningJob = { id: job.id, slot, gpuDevice, controller, done };
			this.active.set(job.id, entry);
			done.finally(() => {
				clearTimeout(timeout);
				this.active.delete(job.id);
				this.occupiedSlots.delete(slot);
				this.wake();
			});
		}
	}

	/** Returns the first running job ID (or undefined when idle). */
	runningId(): string | undefined {
		return this.active.keys().next().value;
	}

	/** Returns all currently running job IDs. */
	runningIds(): string[] {
		return [...this.active.keys()];
	}

	/** Checks whether a specific job is currently executing. */
	isRunning(id: string): boolean {
		return this.active.has(id);
	}

	async stop(id: string) {
		const current = this.active.get(id);
		if (!current) return;
		current.controller.abort();
		this.log(`job ${id} stopped`);
		await current.done;
	}

	async finishCurrent() {
		this.closed = true;
		await this.idle();
	}

	async close() {
		this.closed = true;
		const running = [...this.active.values()];
		if (running.length === 0) return;
		for (const job of running) job.controller.abort();
		await Promise.all(running.map((job) => job.done));
		for (const job of running) {
			if (this.store.get(job.id)?.status === "running") {
				this.store.update(job.id, { status: "queued", startedAt: undefined, progress: undefined });
			}
		}
	}

	idle(): Promise<void> {
		const pending = [...this.active.values()].map((job) => job.done);
		return pending.length > 0 ? Promise.all(pending).then(() => undefined) : Promise.resolve();
	}
}
