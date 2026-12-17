"use server";

import { refusalStatus, screenJob, siteScreeningPolicy } from "./biosecurity";
import { workAccess } from "./work-access";
import { DesignedSequence } from "./bio-formats";
import { MAX_DESIGN_INPUT_CHARS, isDesignEnabled } from "./features";

const DESIGN_DISABLED = { ok: false, status: 404, message: "Protein design is not available on this site." } as const;

const NO_DESIGN_PROVIDER = {
	ok: false,
	status: 501,
	message: "No protein design provider is configured on this site.",
} as const;

async function screenDesign(userId: string) {
	const decision = await screenJob({ kind: "design", sequences: [], requester: userId }, siteScreeningPolicy());
	return decision.allowed ? null : ({ ok: false, status: refusalStatus(decision), message: decision.reason } as const);
}

/** Input parameters for an RFdiffusion backbone design request. */
export type RfdiffusionRequest = {
	/** Contigs specification (e.g. `"80-120"` or `"A10-100/0 50-100"`). */
	contigs: string;
	/** Optional target/motif PDB text. */
	inputPdb?: string;
	/** Optional target hotspot residues (e.g. `["A50", "A51"]`). */
	hotspotRes?: string[];
	/** Number of denoising steps (1-50, default 50). */
	diffusionSteps?: number;
};

/** Result of an RFdiffusion backbone generation run. */
export type RfdiffusionResult =
	| {
			ok: true;
			structure: { text: string; format: "pdb" };
			durationMs: number;
	  }
	| { ok: false; status: number; message: string };

/** Input parameters for a ProteinMPNN inverse-folding request. */
export type ProteinMpnnRequest = {
	/** Backbone PDB coordinate text to design sequences for. */
	inputPdb: string;
	/** Number of candidate sequences to generate (1-20, default 4). */
	numSeqPerTarget?: number;
	/** Sampling temperature (0.01-1.0, default 0.1). */
	samplingTemp?: number;
	/** Whether to use soluble-protein weights. */
	useSolubleModel?: boolean;
	/** Whether to use C-alpha-only backbone coordinates. */
	caOnly?: boolean;
};

/** Result of a ProteinMPNN inverse-folding run. */
export type ProteinMpnnResult =
	| {
			ok: true;
			sequences: DesignedSequence[];
			rawFasta: string;
			durationMs: number;
	  }
	| { ok: false; status: number; message: string };

/** RFD4-Proteina tasks this app can send (partial diffusion needs an extra block it does not build). */
export type ProteinaTask =
	| "generation"
	| "motif_scaffolding"
	| "small_molecule_binder"
	| "antibody_design"
	| "enzyme_design"
	| "inverse_folding";

/** Input parameters for an RFD4-Proteina design request. */
export type Rfd4ProteinaRequest = {
	/** Design task type. */
	task: ProteinaTask;
	/** Annotated mmCIF text describing the design: the atoms to keep and the conditions in extra `_atom_site` columns. Required. */
	inputCif: string;
	/** Number of candidate replicates to generate (1-8, default 1). */
	numReplicates?: number;
};

/** One candidate design returned by RFD4-Proteina. */
export type ProteinaDesign = {
	/** Design identifier. */
	designId: string;
	/** Amino acid sequence, when present (`X` marks non-protein tokens). */
	sequence?: string;
	/** Generated coordinate structure, when present. */
	structure?: { text: string; format: "cif" };
	/** Per-design metrics, when present. */
	metrics?: Record<string, unknown>;
};

/** Result of an RFD4-Proteina run. */
export type Rfd4ProteinaResult =
	| {
			ok: true;
			task: string;
			designs: ProteinaDesign[];
			warnings?: string[];
			durationMs: number;
	  }
	| { ok: false; status: number; message: string };

const PROTEINA_TASKS = new Set<string>([
	"generation",
	"motif_scaffolding",
	"small_molecule_binder",
	"antibody_design",
	"enzyme_design",
	"inverse_folding",
]);

function badText(value: unknown): boolean {
	return value !== undefined && typeof value !== "string";
}

/**
 * Validates an RFdiffusion backbone design request.
 * Refuses when `FEATURE_DESIGN` is off, and no design provider is wired up yet.
 * @param request Contigs, optional input PDB, hotspot residues, and diffusion steps.
 * @returns A validation error, or that design is unavailable.
 */
export async function runRfdiffusion(request: RfdiffusionRequest): Promise<RfdiffusionResult> {
	const access = await workAccess();
	if (!access.ok) return access;
	if (!isDesignEnabled()) return DESIGN_DISABLED;
	if (!request || badText(request.contigs) || badText(request.inputPdb)) {
		return { ok: false, status: 400, message: "contigs and inputPdb must be text." };
	}
	const rawHotspots: unknown = request.hotspotRes;
	if (
		rawHotspots !== undefined &&
		(!Array.isArray(rawHotspots) ||
			rawHotspots.length > 200 ||
			rawHotspots.some((item) => typeof item !== "string" || item.length > 20))
	) {
		return { ok: false, status: 400, message: "hotspotRes must be a list of at most 200 short residue names such as A50." };
	}
	const contigs = (request.contigs ?? "").trim();
	if (!contigs || contigs.length > 500) {
		return { ok: false, status: 400, message: "Provide a valid contigs string (for example 80-120)." };
	}
	const steps = request.diffusionSteps ?? 50;
	if (!Number.isInteger(steps) || steps < 1 || steps > 50) {
		return { ok: false, status: 400, message: "diffusionSteps must be an integer from 1 to 50." };
	}
	if ((request.inputPdb?.length ?? 0) > MAX_DESIGN_INPUT_CHARS) {
		return { ok: false, status: 400, message: "The input PDB is too large to send." };
	}
	return (await screenDesign(access.userId)) ?? NO_DESIGN_PROVIDER;
}

/**
 * Validates a ProteinMPNN inverse-folding request.
 * Refuses when `FEATURE_DESIGN` is off, and no design provider is wired up yet.
 * @param request Backbone PDB text and sampling settings.
 * @returns A validation error, or that design is unavailable.
 */
export async function runProteinMpnn(request: ProteinMpnnRequest): Promise<ProteinMpnnResult> {
	const access = await workAccess();
	if (!access.ok) return access;
	if (!isDesignEnabled()) return DESIGN_DISABLED;
	if (!request || badText(request.inputPdb)) {
		return { ok: false, status: 400, message: "inputPdb must be text." };
	}
	const inputPdb = (request.inputPdb ?? "").trim();
	if (!inputPdb) {
		return { ok: false, status: 400, message: "Provide a backbone PDB structure for ProteinMPNN." };
	}
	if (inputPdb.length > MAX_DESIGN_INPUT_CHARS) {
		return { ok: false, status: 400, message: "The input PDB is too large to send." };
	}
	const numSeq = request.numSeqPerTarget ?? 4;
	if (!Number.isInteger(numSeq) || numSeq < 1 || numSeq > 20) {
		return { ok: false, status: 400, message: "numSeqPerTarget must be an integer from 1 to 20." };
	}
	const temp = request.samplingTemp ?? 0.1;
	if (!Number.isFinite(temp) || temp < 0.01 || temp > 1.0) {
		return { ok: false, status: 400, message: "samplingTemp must be a number from 0.01 to 1.0." };
	}
	return (await screenDesign(access.userId)) ?? NO_DESIGN_PROVIDER;
}

/**
 * Validates an RFD4-Proteina design request.
 * Refuses when `FEATURE_DESIGN` is off, and no design provider is wired up yet.
 * @param request Task, annotated mmCIF input and number of replicates.
 * @returns A validation error, or that design is unavailable.
 */
export async function runRfd4Proteina(request: Rfd4ProteinaRequest): Promise<Rfd4ProteinaResult> {
	const access = await workAccess();
	if (!access.ok) return access;
	if (!isDesignEnabled()) return DESIGN_DISABLED;
	if (!request || !PROTEINA_TASKS.has(request.task)) {
		return { ok: false, status: 400, message: "Unknown RFD4-Proteina task." };
	}
	if (badText(request.inputCif)) {
		return { ok: false, status: 400, message: "inputCif must be text." };
	}
	const cif = (request.inputCif ?? "").trim();
	if (!cif) {
		return { ok: false, status: 400, message: "RFD4-Proteina needs an annotated mmCIF input file." };
	}
	if (cif.length > MAX_DESIGN_INPUT_CHARS) {
		return { ok: false, status: 400, message: "The input mmCIF is too large to send." };
	}
	const replicates = request.numReplicates ?? 1;
	if (!Number.isInteger(replicates) || replicates < 1 || replicates > 8) {
		return { ok: false, status: 400, message: "numReplicates must be an integer from 1 to 8." };
	}
	return (await screenDesign(access.userId)) ?? NO_DESIGN_PROVIDER;
}
