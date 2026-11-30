import { Runner } from "./boltz";
import { JobStore } from "./store";
import { errorText } from "./log";

/** How long to wait before trying to start a job again after its status could not be saved, in milliseconds. */
const START_RETRY_MS = 30_000;

/**
 * Runs queued jobs one at a time, oldest first. Call `wake` after adding or
 * requeueing a job, and `stop` before editing or deleting the running one.
 * `finishCurrent` lets the running job finish but starts nothing after it,
 * for restarting into an update; `close` stops the running job instead.
 */
export class JobQueue {
	private current: { id: string; controller: AbortController; done: Promise<void> } | null = null;
	private closed = false;

	constructor(
		private readonly store: JobStore,
		private readonly runner: Runner,
		private readonly log: (message: string) => void = () => {},
		private readonly retryMs: number = START_RETRY_MS,
	) {}

	wake() {
		if (this.current || this.closed) return;
		const job = this.store.nextQueued();
		if (!job) return;
		const controller = new AbortController();
		try {
			this.store.update(job.id, { status: "running", startedAt: new Date().toISOString(), error: undefined, finishedAt: undefined });
		} catch (error) {
			this.log(`job ${job.id} failed to start: ${errorText(error)}; trying again in ${Math.round(this.retryMs / 1000)} s`);
			setTimeout(() => this.wake(), this.retryMs).unref?.();
			return;
		}
		this.log(`job ${job.id} (${job.name}) started`);
		const done = this.runner(job.id, job.chains, controller.signal)
			.then((text) => {
				if (controller.signal.aborted || !this.store.get(job.id)) return;
				this.store.writeResult(job.id, text);
				this.store.update(job.id, { status: "done", finishedAt: new Date().toISOString() });
				this.log(`job ${job.id} done`);
			})
			.catch((error: unknown) => {
				if (controller.signal.aborted) return;
				const message = errorText(error);
				try {
					this.store.update(job.id, { status: "failed", finishedAt: new Date().toISOString(), error: message });
				} catch (updateError) {
					this.log(`job ${job.id} failed to save error: ${errorText(updateError)}`);
				}
				this.log(`job ${job.id} failed: ${message}`);
			});
		this.current = { id: job.id, controller, done };
		done.finally(() => {
			this.current = null;
			this.wake();
		});
	}

	runningId(): string | undefined {
		return this.current?.id;
	}

	async stop(id: string) {
		const current = this.current;
		if (!current || current.id !== id) return;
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
		const current = this.current;
		if (!current) return;
		current.controller.abort();
		await current.done;
		if (this.store.get(current.id)?.status === "running") {
			this.store.update(current.id, { status: "queued", startedAt: undefined });
		}
	}

	idle(): Promise<void> {
		return this.current?.done ?? Promise.resolve();
	}
}
