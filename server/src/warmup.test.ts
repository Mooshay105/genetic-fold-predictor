import { describe, expect, test } from "bun:test";
import type { Runner } from "./boltz";
import { WARMUP_SEQUENCE, warmUpEngines, warmupTargets } from "./warmup";

describe("warmup", () => {
	test("warmupTargets expands Boltz to both models and keeps each engine once", () => {
		expect(warmupTargets(["boltz", "chai1", "Chai-1", "openfold3"])).toEqual(["boltz2", "boltz1", "chai1", "openfold3"]);
		expect(warmupTargets(["boltz1", "protenix"])).toEqual(["boltz1", "protenix"]);
		expect(warmupTargets(["esmfold", "nope"])).toEqual(["esmfold"]);
		expect(warmupTargets(["alphafold3"])).toEqual([]);
	});

	test("warmUpEngines folds a tiny protein with each engine without MSAs and reports failures", async () => {
		const calls: { id: string; model?: string; msaMode?: string; sequence: string }[] = [];
		const runner: Runner = async (id, chains, _signal, extra) => {
			calls.push({ id, model: extra?.model, msaMode: extra?.options?.msaMode, sequence: chains[0].sequence });
			if (extra?.model === "protenix") throw new Error("Protenix exited with code 1. CUDA missing");
			return "data_ok";
		};
		const logs: string[] = [];
		const report = await warmUpEngines(["alphafold3", "boltz2", "protenix", "chai1"], runner, (line) => logs.push(line));
		expect(report.ready).toEqual(["boltz2", "chai1"]);
		expect(report.failed).toEqual([{ engine: "protenix", error: "Protenix exited with code 1. CUDA missing" }]);
		expect(calls.map((c) => c.id)).toEqual(["warmup-boltz2", "warmup-protenix", "warmup-chai1"]);
		for (const call of calls) {
			expect(call.msaMode).toBe("single");
			expect(call.sequence).toBe(WARMUP_SEQUENCE);
		}
		expect(logs.some((line) => line.includes("Chai-1 is ready"))).toBe(true);
	});

	test("warmUpEngines skips the rest once stopped", async () => {
		const controller = new AbortController();
		const runner: Runner = async () => {
			controller.abort();
			throw new Error("aborted");
		};
		const report = await warmUpEngines(["boltz2", "chai1"], runner, () => {}, controller.signal);
		expect(report.ready).toEqual([]);
		expect(report.failed.map((f) => f.error)).toEqual(["aborted", "skipped"]);
	});
});
