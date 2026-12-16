import { MoleculeType } from "./types";

/** All structure prediction models supported across NVIDIA Cloud and local fold-server. */
export type PredictionModel =
	| "boltz2"
	| "boltz1"
	| "openfold3"
	| "chai1"
	| "protenix"
	| "esmfold"
	| "alphafold3";

/** Structure prediction models hosted on NVIDIA's BioNeMo API. */
export type CloudModel = "boltz2";

/** Local structure prediction engines supported by `fold-server`. */
export type LocalEngine = "boltz2" | "boltz1" | "chai1" | "protenix" | "openfold3" | "esmfold" | "alphafold3";

/** Protein design models hosted on NVIDIA's BioNeMo API. */
export type DesignModel = "rfdiffusion" | "proteinmpnn" | "rfd4-proteina";

/** Where a structure prediction model can run. */
export type ModelBackend = "nvidia-cloud" | "fold-server";

/** Capability and display metadata for one structure prediction model. */
export type ModelSpec = {
	/** Model identifier. */
	id: PredictionModel;
	/** Display label shown in UI selectors and provenance. */
	label: string;
	/** Short summary of what the model handles. */
	description: string;
	/** Backends capable of running this model. */
	backends: readonly ModelBackend[];
	/** Molecule types accepted by the model. */
	supportedMolecules: readonly MoleculeType[];
	/** Maximum number of total chain copies allowed, if restricted. */
	maxChains?: number;
	/** Minimum number of total chain copies required, if restricted. */
	minChains?: number;
	/** Maximum residue length per chain on NVIDIA Cloud, if stricter than default. */
	maxResidues?: number;
	/** Whether the model can take external MSAs. */
	supportsMsa: boolean;
	/** Default output structure file format. */
	defaultFormat: "cif" | "pdb";
};

/** Ordered list of all cloud structure prediction models. */
export const CLOUD_MODELS: readonly CloudModel[] = ["boltz2"];

/** Ordered list of all local `fold-server` prediction engines. */
export const LOCAL_ENGINES: readonly LocalEngine[] = [
	"boltz2",
	"boltz1",
	"chai1",
	"protenix",
	"openfold3",
	"esmfold",
	"alphafold3",
];

/** Ordered list of all prediction models shown in the app. */
export const ALL_PREDICTION_MODELS: readonly PredictionModel[] = [
	"boltz2",
	"boltz1",
	"chai1",
	"protenix",
	"openfold3",
	"esmfold",
	"alphafold3",
];

/** Complete capability catalog for every structure prediction model. */
export const MODEL_CATALOG: Record<PredictionModel, ModelSpec> = {
	boltz2: {
		id: "boltz2",
		label: "Boltz-2",
		description: "Proteins, DNA, RNA, ligands, constraints, and binding affinity.",
		backends: ["nvidia-cloud", "fold-server"],
		supportedMolecules: ["protein", "dna", "rna", "ligand"],
		supportsMsa: true,
		defaultFormat: "cif",
	},
	openfold3: {
		id: "openfold3",
		label: "OpenFold3",
		description: "Open AlphaFold3-style biomolecular complex prediction on your local fold-server.",
		backends: ["fold-server"],
		supportedMolecules: ["protein", "dna", "rna", "ligand"],
		supportsMsa: true,
		defaultFormat: "pdb",
	},
	boltz1: {
		id: "boltz1",
		label: "Boltz-1",
		description: "Original Boltz complex folding on your local fold-server.",
		backends: ["fold-server"],
		supportedMolecules: ["protein", "dna", "rna", "ligand"],
		supportsMsa: true,
		defaultFormat: "cif",
	},
	chai1: {
		id: "chai1",
		label: "Chai-1",
		description: "Apache 2.0 multi-modal folding for proteins, nucleic acids, and ligands.",
		backends: ["fold-server"],
		supportedMolecules: ["protein", "dna", "rna", "ligand"],
		supportsMsa: true,
		defaultFormat: "cif",
	},
	protenix: {
		id: "protenix",
		label: "Protenix",
		description: "ByteDance open AlphaFold3 reproduction on your local fold-server.",
		backends: ["fold-server"],
		supportedMolecules: ["protein", "dna", "rna", "ligand"],
		supportsMsa: true,
		defaultFormat: "cif",
	},
	esmfold: {
		id: "esmfold",
		label: "ESMFold",
		description: "Fast language-model protein folding with no MSA required.",
		backends: ["fold-server"],
		supportedMolecules: ["protein"],
		supportsMsa: false,
		defaultFormat: "pdb",
	},
	alphafold3: {
		id: "alphafold3",
		label: "AlphaFold3",
		description: "Local AlphaFold3 runner (requires your own DeepMind weights).",
		backends: ["fold-server"],
		supportedMolecules: ["protein", "dna", "rna", "ligand"],
		supportsMsa: true,
		defaultFormat: "cif",
	},
};

/** Display labels for all structure prediction models. */
export const MODEL_LABELS: Record<PredictionModel, string> = {
	boltz2: MODEL_CATALOG.boltz2.label,
	openfold3: MODEL_CATALOG.openfold3.label,
	boltz1: MODEL_CATALOG.boltz1.label,
	chai1: MODEL_CATALOG.chai1.label,
	protenix: MODEL_CATALOG.protenix.label,
	esmfold: MODEL_CATALOG.esmfold.label,
	alphafold3: MODEL_CATALOG.alphafold3.label,
};

/** Display labels for NVIDIA hosted protein design models. */
export const DESIGN_MODEL_LABELS: Record<DesignModel, string> = {
	rfdiffusion: "RFdiffusion",
	proteinmpnn: "ProteinMPNN",
	"rfd4-proteina": "RFD4-Proteina",
};

const PREDICTION_MODEL_SET = new Set<string>(ALL_PREDICTION_MODELS);
const CLOUD_MODEL_SET = new Set<string>(CLOUD_MODELS);
const LOCAL_ENGINE_SET = new Set<string>(LOCAL_ENGINES);

/**
 * Checks whether a value is a recognized structure prediction model ID.
 * @param value Candidate value.
 * @returns True when `value` is a valid `PredictionModel`.
 */
export function isPredictionModel(value: unknown): value is PredictionModel {
	return typeof value === "string" && PREDICTION_MODEL_SET.has(value);
}

/**
 * Checks whether a prediction model is available on NVIDIA's hosted BioNeMo API.
 * @param value Candidate value.
 * @returns True when `value` is a `CloudModel`.
 */
export function isCloudModel(value: unknown): value is CloudModel {
	return typeof value === "string" && CLOUD_MODEL_SET.has(value);
}

/**
 * Checks whether a value is a valid local `fold-server` engine ID.
 * @param value Candidate value.
 * @returns True when `value` is a `LocalEngine`.
 */
export function isLocalEngine(value: unknown): value is LocalEngine {
	return typeof value === "string" && LOCAL_ENGINE_SET.has(value);
}

/**
 * Explains how to get an engine onto a fold-server, which differs by engine.
 * @param engine The engine that is missing.
 * @returns A sentence for an error message.
 */
export function engineInstallHint(engine: LocalEngine): string {
	if (engine === "alphafold3") {
		return 'AlphaFold3 is set up by hand, not by "fold-server engines install": run "fold-server engines alphafold3" on that machine for the steps, then start fold-server with --alphafold3 <command> (see the Docs page).';
	}
	return 'Install it with "fold-server engines install" on that machine, then restart fold-server.';
}

/**
 * Tells whether a fold-server is known to lack an engine.
 * @param engine The engine a job would use.
 * @param available The engines the server reported, if it reported any.
 * @returns True when the server reported its engines and `engine` is not one of them.
 */
export function engineMissing(engine: LocalEngine, available: readonly LocalEngine[] | undefined): boolean {
	return available !== undefined && !available.includes(engine);
}

/**
 * Prevents a legacy server from silently running Boltz-2 for a different model.
 * @param engine The engine selected for the job.
 * @param available The server's engines, or undefined while server information is unavailable.
 * @returns An explanation when the job cannot be sent, otherwise null.
 */
export function serverEngineError(engine: LocalEngine, available: readonly LocalEngine[] | undefined): string | null {
	if (!available && engine !== "boltz2") {
		return `Could not confirm that your fold server supports ${MODEL_LABELS[engine]}. Refresh Jobs and try again.`;
	}
	if (engineMissing(engine, available)) {
		return `${MODEL_LABELS[engine]} is not installed on your fold server. ${engineInstallHint(engine)} Or pick another model.`;
	}
	return null;
}

/**
 * Validates whether the given chains are compatible with a prediction model's capabilities.
 * @param model Target prediction model.
 * @param chains Chains to check.
 * @returns An error message when incompatible, or `null` when valid.
 */
export function validateChainsForModel(
	model: PredictionModel,
	chains: readonly { type: MoleculeType; sequence: string; copies?: number; ligandFormat?: string }[],
): string | null {
	const spec = MODEL_CATALOG[model];
	const unsupported = chains.find((c) => !spec.supportedMolecules.includes(c.type));
	if (unsupported) {
		const allowed = spec.supportedMolecules.join(", ");
		return `${spec.label} only supports ${allowed} chains (not ${unsupported.type}).`;
	}
	if (model === "chai1" && chains.some((c) => c.type === "ligand" && c.ligandFormat === "ccd")) {
		return "Chai-1 takes ligands as SMILES only (not CCD codes).";
	}
	const totalCopies = chains.reduce((sum, c) => sum + Math.max(1, c.copies ?? 1), 0);
	if (spec.maxChains !== undefined && totalCopies > spec.maxChains) {
		return `${spec.label} accepts at most ${spec.maxChains} chain.`;
	}
	if (spec.minChains !== undefined && totalCopies < spec.minChains) {
		return `${spec.label} requires at least ${spec.minChains} protein chains.`;
	}
	if (spec.maxResidues !== undefined) {
		const tooLong = chains.find((c) => c.type !== "ligand" && c.sequence.length > spec.maxResidues!);
		if (tooLong) {
			return `${spec.label} accepts chains up to ${spec.maxResidues} residues.`;
		}
	}
	return null;
}
