import { type ScreeningPolicy, screenJob, screeningSequences } from "../../utils/biosecurity";
import { type AuditLog, recordScreeningRefusal, toScreeningClearance } from "./audit";
import type { JobStore } from "./store";

/** What the background screener reports to the rest of the server. */
export type ScreeningWorkerHooks = {
	/** Metadata-only log of refusals and outages. */
	audit?: AuditLog;
	/** Called after a job is cleared and moved to the queue. */
	onCleared: () => void;
	onError?: () => void;
};

/**
 * Screens jobs in the `screening` status one at a time, for providers that take
 * minutes. A job edited during screening is checked again. A job
 * that is cancelled or deleted is dropped. Nothing about the sequences is logged.
 */
export class ScreeningWorker {
	private busy = false;
	private closed = false;
	private retry?: ReturnType<typeof setTimeout>;

	constructor(
		private readonly store: JobStore,
		private readonly policy: ScreeningPolicy,
		private readonly hooks: ScreeningWorkerHooks,
	) {}

	/** Starts screening waiting jobs unless a screen is already running. */
	wake(): void {
		if (this.busy || this.closed) return;
		clearTimeout(this.retry);
		this.busy = true;
		void this.drain();
	}

	/** Whether a screen is in progress. */
	isBusy(): boolean {
		return this.busy;
	}

	/** Stops picking up new jobs. A screen in progress finishes but its result is still applied. */
	close(): void {
		this.closed = true;
		clearTimeout(this.retry);
	}

	private async drain(): Promise<void> {
		try {
			for (let job = this.store.nextScreening(); job && !this.closed; job = this.store.nextScreening()) {
				const decision = await screenJob(
					{ kind: "fold", sequences: screeningSequences(job.chains), ...(job.owner ? { requester: job.owner } : {}) },
					this.policy,
				);
				const current = this.store.get(job.id);
				if (current !== job || current.status !== "screening") continue;
				const at = new Date().toISOString();
				if (decision.allowed) {
					this.store.update(job.id, {
						status: "queued",
						screening: toScreeningClearance(decision, at),
					});
					this.hooks.onCleared();
					continue;
				}
				recordScreeningRefusal(this.hooks.audit, decision, {
					at,
					requester: job.owner,
					scope: job.ownerScope,
					jobId: job.id,
				});
				this.store.update(job.id, { status: "failed", error: decision.reason, finishedAt: at, screening: undefined });
			}
		} catch {
			if (!this.closed) {
				this.retry = setTimeout(() => this.wake(), 30_000);
				this.retry.unref();
				this.hooks.onError?.();
			}
		} finally {
			this.busy = false;
		}
	}
}
