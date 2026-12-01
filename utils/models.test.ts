import { describe, expect, test } from "bun:test";
import {
	ALL_PREDICTION_MODELS,
	CLOUD_MODELS,
	DESIGN_MODEL_LABELS,
	LOCAL_ENGINES,
	MODEL_CATALOG,
	MODEL_LABELS,
	isCloudModel,
	isLocalEngine,
	isPredictionModel,
	validateChainsForModel,
} from "./models";

describe("models catalog", () => {
	test("covers every cloud model and local engine in ALL_PREDICTION_MODELS", () => {
		for (const m of CLOUD_MODELS) {
			expect(ALL_PREDICTION_MODELS).toContain(m);
			expect(MODEL_CATALOG[m].backends).toContain("nvidia-cloud");
		}
		for (const e of LOCAL_ENGINES) {
			expect(ALL_PREDICTION_MODELS).toContain(e);
			expect(MODEL_CATALOG[e].backends).toContain("fold-server");
		}
		for (const m of ALL_PREDICTION_MODELS) {
			expect(MODEL_LABELS[m]).toBe(MODEL_CATALOG[m].label);
		}
		expect(DESIGN_MODEL_LABELS.rfdiffusion).toBe("RFdiffusion");
		expect(DESIGN_MODEL_LABELS.proteinmpnn).toBe("ProteinMPNN");
		expect(DESIGN_MODEL_LABELS["rfd4-proteina"]).toBe("RFD4-Proteina");
	});

	test("type guards distinguish cloud, local, and invalid models", () => {
		expect(isPredictionModel("boltz2")).toBe(true);
		expect(isPredictionModel("chai1")).toBe(true);
		expect(isPredictionModel("unknown")).toBe(false);
		expect(isPredictionModel(42)).toBe(false);

		expect(isCloudModel("boltz2")).toBe(true);
		expect(isCloudModel("openfold3")).toBe(true);
		expect(isCloudModel("chai1")).toBe(false);
		expect(isCloudModel("esmfold")).toBe(false);

		expect(isLocalEngine("boltz2")).toBe(true);
		expect(isLocalEngine("boltz1")).toBe(true);
		expect(isLocalEngine("chai1")).toBe(true);
		expect(isLocalEngine("protenix")).toBe(true);
		expect(isLocalEngine("openfold3")).toBe(true);
		expect(isLocalEngine("esmfold")).toBe(true);
		expect(isLocalEngine("alphafold3")).toBe(true);
		expect(isLocalEngine("unknown")).toBe(false);
	});

	test("validateChainsForModel checks molecule types, chain counts, and lengths", () => {
		const prot = { type: "protein" as const, sequence: "MKTAYIAKQRQ" };
		const dna = { type: "dna" as const, sequence: "ACGTACGT" };

		expect(validateChainsForModel("boltz2", [prot, dna])).toBeNull();
		expect(validateChainsForModel("openfold3", [prot, dna])).toBeNull();
		expect(validateChainsForModel("esmfold", [prot])).toBeNull();
		expect(validateChainsForModel("esmfold", [prot, dna])).toContain("only supports protein");
	});
});
