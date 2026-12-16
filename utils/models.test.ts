import { describe, expect, test } from "bun:test";
import {
	ALL_PREDICTION_MODELS,
	CLOUD_MODELS,
	DESIGN_MODEL_LABELS,
	LOCAL_ENGINES,
	MODEL_CATALOG,
	MODEL_LABELS,
	engineInstallHint,
	engineMissing,
	isCloudModel,
	isLocalEngine,
	isPredictionModel,
	serverEngineError,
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
		expect(isCloudModel("openfold3")).toBe(false);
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

	test("validateChainsForModel rejects CCD ligands for Chai-1 only", () => {
		const ccd = { type: "ligand" as const, sequence: "ATP", ligandFormat: "ccd" };
		const smiles = { type: "ligand" as const, sequence: "CCO", ligandFormat: "smiles" };
		expect(validateChainsForModel("chai1", [ccd])).toContain("SMILES only");
		expect(validateChainsForModel("chai1", [smiles])).toBeNull();
		expect(validateChainsForModel("boltz2", [ccd])).toBeNull();
	});

	test("engineInstallHint points AlphaFold3 at its steps and the rest at engines install", () => {
		expect(engineInstallHint("chai1")).toContain("fold-server engines install");
		expect(engineInstallHint("esmfold")).toContain("fold-server engines install");
		expect(engineInstallHint("alphafold3")).toContain("fold-server engines alphafold3");
		expect(engineInstallHint("alphafold3")).toContain("--alphafold3");
		expect(engineInstallHint("alphafold3")).toContain("by hand");
	});

	test("server submissions require confirmation for engines other than the legacy default", () => {
		expect(serverEngineError("chai1", undefined)).toContain("Could not confirm");
		expect(serverEngineError("boltz2", undefined)).toBeNull();
		expect(serverEngineError("chai1", ["boltz2"])).toContain("not installed");
		expect(serverEngineError("boltz2", [])).toContain("not installed");
		expect(serverEngineError("chai1", ["chai1"])).toBeNull();
	});

	test("engineMissing only reports an engine missing when the server listed its engines", () => {
		expect(engineMissing("chai1", undefined)).toBe(false);
		expect(engineMissing("chai1", ["boltz2"])).toBe(true);
		expect(engineMissing("boltz2", ["boltz2"])).toBe(false);
	});
});
