import { LocalEngine, MODEL_LABELS } from "../../utils/models";
import type { Runner } from "./boltz";
import { findManagedEngine } from "./engine-install";
import { errorText } from "./log";

/** The 20-residue Trp-cage miniprotein folded by each warm-up job: small enough to finish quickly on a CPU. */
export const WARMUP_SEQUENCE = "NLYIQWLKDGGPSSGRPPPS";

/** Result of warming up the engines. */
export type WarmupReport = {
	/** Engines that finished their warm-up job, so their weights are on disk. */
	ready: LocalEngine[];
	/** Engines whose warm-up job failed, with the reason. */
	failed: { engine: LocalEngine; error: string }[];
};

/**
 * Turns engine names into the local engines to warm up. Boltz covers both Boltz-2 and Boltz-1,
 * which download separate weights.
 * @param names Managed engine keys or local engine names, such as `boltz`, `chai1` or `boltz1`.
 * @returns The engines, each once, in the order given.
 */
export function warmupTargets(names: readonly string[]): LocalEngine[] {
	const engines: LocalEngine[] = [];
	for (const name of names) {
		const key = name.toLowerCase().replace(/[-_\s]/g, "");
		const spec = findManagedEngine(key);
		const picked: LocalEngine[] =
			key === "boltz1" || key === "boltz2" ? [key] : spec?.key === "boltz" ? ["boltz2", "boltz1"] : spec ? [spec.key] : [];
		for (const engine of picked) if (!engines.includes(engine)) engines.push(engine);
	}
	return engines;
}

/**
 * Folds a tiny protein once with each engine, so each one downloads its weights the way it does on
 * its first job and shows that it runs. No MSA server is used.
 * @param engines Engines to warm up.
 * @param runner The same runner `fold-server start` uses.
 * @param log Receives one line per engine.
 * @param signal Stops the remaining warm-up jobs when aborted.
 * @returns Which engines are ready and which failed.
 */
export async function warmUpEngines(
	engines: readonly LocalEngine[],
	runner: Runner,
	log: (message: string) => void,
	signal: AbortSignal = new AbortController().signal,
): Promise<WarmupReport> {
	const report: WarmupReport = { ready: [], failed: [] };
	for (const engine of engines) {
		if (engine === "alphafold3") continue;
		if (signal.aborted) {
			report.failed.push({ engine, error: "skipped" });
			continue;
		}
		log(`Warming up ${MODEL_LABELS[engine]} (downloads its weights on the first run, which can take a while)...`);
		try {
			await runner(`warmup-${engine}`, [{ id: "A", type: "protein", sequence: WARMUP_SEQUENCE }], signal, {
				model: engine,
				options: { msaMode: "single" },
			});
			log(`${MODEL_LABELS[engine]} is ready.`);
			report.ready.push(engine);
		} catch (error) {
			const message = errorText(error);
			log(`Warning: the ${MODEL_LABELS[engine]} warm-up failed: ${message}`);
			report.failed.push({ engine, error: message });
		}
	}
	return report;
}
