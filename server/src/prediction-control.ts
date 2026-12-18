import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { previewPermission } from "../../utils/preview-permission";
import { channelOf } from "./update";
import type { ScreeningProvider } from "../../utils/biosecurity";
import type { Runner } from "./boltz";

export const PREDICTIONS_PAUSED = "Predictions are paused or the prediction switch could not be verified.";

type Probe = (url: string, init: RequestInit) => Promise<Response>;
type Check = () => Promise<boolean>;

const STABLE_CONTROL = "https://protein-fold-predictor.malcolmjh.com/api/predictions";
const BETA_CONTROL = "https://flags.vercel.com/v1/datafile";

function betaCredential(): string {
	return readFileSync(join(homedir(), ".config", "fold-server", "preview-flags-key"), "utf8").trim();
}

export async function checkPredictions(version: string, probe: Probe = fetch, credential = betaCredential): Promise<boolean> {
	try {
		const beta = channelOf(version) === "beta";
		const token = beta ? credential() : undefined;
		if (beta && (!token?.startsWith("vf_server_") || /\s/.test(token))) return false;
		const response = await probe(beta ? BETA_CONTROL : STABLE_CONTROL, {
			...(token ? { headers: { Authorization: "Bearer " + token } } : {}),
			cache: "no-store",
			credentials: "omit",
			redirect: "error",
			signal: AbortSignal.timeout(5000),
		});
		if (response.status !== 200 || response.redirected) return false;
		return beta ? previewPermission(await response.json()) : (await response.text()) === "enabled";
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

export function guardedProvider(provider: ScreeningProvider, check: Check): ScreeningProvider {
	return {
		name: provider.name,
		screen: (request, signal) => guarded(signal, check, (active) => provider.screen(request, active), 30_000, (decision) => decision.allowed === false),
	};
}

export function guardedRunner(runner: Runner, check: Check, interval = 30_000): Runner {
	return (id, chains, signal, extra) => guarded(signal, check, (active) => runner(id, chains, active, extra), interval);
}
