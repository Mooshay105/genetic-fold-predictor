import type { ScreeningProvider } from "../../utils/biosecurity";
import type { Runner } from "./boltz";

export const PREDICTIONS_PAUSED = "Predictions are paused or the prediction switch could not be verified.";

type Probe = (url: string, init: RequestInit) => Promise<Response>;
type Check = () => Promise<boolean>;

export async function checkPredictions(probe: Probe = fetch): Promise<boolean> {
	try {
		const response = await probe("https://protein-fold-predictor.malcolmjh.com/api/predictions", {
			cache: "no-store",
			credentials: "omit",
			redirect: "error",
			signal: AbortSignal.timeout(5000),
		});
		return response.status === 200 && (await response.text()) === "enabled";
	} catch {
		return false;
	}
}

async function guarded<T>(
	signal: AbortSignal,
	check: Check,
	operation: (signal: AbortSignal) => Promise<T>,
	interval: number,
	isRefusal?: (result: T) => boolean,
): Promise<T> {
	if (!(await check())) throw new Error(PREDICTIONS_PAUSED);
	signal.throwIfAborted();
	const stop = new AbortController();
	const combined = AbortSignal.any([signal, stop.signal]);
	let timer: ReturnType<typeof setTimeout>;
	let finished = false;
	async function monitor() {
		if (!(await check().catch(() => false))) stop.abort(new Error(PREDICTIONS_PAUSED));
		if (!finished && !combined.aborted) timer = setTimeout(monitor, interval);
	}
	timer = setTimeout(monitor, interval);
	try {
		const result = await operation(combined);
		if (isRefusal?.(result)) return result;
		combined.throwIfAborted();
		if (!(await check())) throw new Error(PREDICTIONS_PAUSED);
		combined.throwIfAborted();
		return result;
	} catch (error) {
		stop.signal.throwIfAborted();
		throw error;
	} finally {
		finished = true;
		clearTimeout(timer);
	}
}

export function guardedProvider(provider: ScreeningProvider, check: Check = checkPredictions): ScreeningProvider {
	return {
		name: provider.name,
		screen: (request, signal) => guarded(signal, check, (active) => provider.screen(request, active), 30_000, (decision) => decision.allowed === false),
	};
}

export function guardedRunner(runner: Runner, check: Check = checkPredictions, interval = 30_000): Runner {
	return (id, chains, signal, extra) => guarded(signal, check, (active) => runner(id, chains, active, extra), interval);
}
