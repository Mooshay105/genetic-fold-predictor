import { type ScreeningPolicy, screenJob, screeningSequences } from "../../utils/biosecurity";
import type { AuditLog } from "./audit";
import type { JobStore } from "./store";

/** What the background screener reports to the rest of the server. */
export type ScreeningWorkerHooks = {
	/** Metadata-only log of refusals and outages. */
	audit?: AuditLog;
	/** Called after a job is cleared and moved to the queue. */
	onCleared: () => void;
};

/**
 * Screens jobs in the `screening` status one at a time, for providers that take
 * minutes. A job whose sequences change while it is being screened is screened again; a job
 * that is cancelled or deleted is dropped. Nothing about the sequences is logged.
 */
export class ScreeningWorker {
	private busy = false;
	private closed = false;

	constructor(
		private readonly store: JobStore,
		private readonly policy: ScreeningPolicy,
		private readonly hooks: ScreeningWorkerHooks,
	) {}

	/** Starts screening waiting jobs unless a screen is already running. */
	wake(): void {
		if (this.busy || this.closed) return;
		this.busy = true;
		void this.drain().finally(() => {
			this.busy = false;
		});
	}

	/** Whether a screen is in progress. */
	isBusy(): boolean {
		return this.busy;
	}

	/** Stops picking up new jobs. A screen in progress finishes but its result is still applied. */
	close(): void {
		this.closed = true;
	}

	private async drain(): Promise<void> {
		for (let job = this.store.nextScreening(); job && !this.closed; job = this.store.nextScreening()) {
			const decision = await screenJob(
				{ kind: "fold", sequences: screeningSequences(job.chains), ...(job.owner ? { requester: job.owner } : {}) },
				this.policy,
			);
			const current = this.store.get(job.id);
			if (!current || current.status !== "screening" || current.chains !== job.chains) continue;
			const at = new Date().toISOString();
			if (decision.allowed) {
				this.store.update(job.id, {
					status: "queued",
					screening: {
						provider: decision.provider,
						...(decision.reference ? { reference: decision.reference } : {}),
						...(decision.note ? { note: decision.note } : {}),
						at,
					},
				});
				this.hooks.onCleared();
				continue;
			}
			try {
				this.hooks.audit?.record({
					at,
					kind: "fold",
					outcome: decision.unavailable ? "unavailable" : "refused",
					provider: decision.provider,
					requester: job.owner,
					scope: job.ownerScope,
					jobId: job.id,
				});
			} catch {}
			this.store.update(job.id, { status: "failed", error: decision.reason, finishedAt: at, screening: undefined });
		}
	}
}
