"use server";

import { DesignedSequence, parseMpnnFasta } from "./bio-formats";
import { MAX_DESIGN_INPUT_CHARS, NVIDIA_STATUS_MESSAGES, postNvidiaNim } from "./nvidia";

const DESIGN_ENDPOINTS = {
	rfdiffusion: "https://health.api.nvidia.com/v1/biology/ipd/rfdiffusion/generate",
	proteinmpnn: "https://health.api.nvidia.com/v1/biology/ipd/proteinmpnn/predict",
	"rfd4-proteina": "https://health.api.nvidia.com/v1/biology/ipd/rfd4-proteina/generative",
} as const;

/** Input parameters for an NVIDIA RFdiffusion backbone design request. */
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

/** Input parameters for an NVIDIA ProteinMPNN inverse-folding request. */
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

/** Input parameters for an NVIDIA RFD4-Proteina design request. */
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

function getApiKey(): string | null {
	return process.env.NVIDIA_API_KEY || null;
}

/**
 * Generates a de novo protein backbone or target binder with NVIDIA's hosted RFdiffusion NIM.
 * @param request Contigs, optional input PDB, hotspot residues, and diffusion steps.
 * @returns Generated PDB structure or an error object.
 */
export async function runRfdiffusion(request: RfdiffusionRequest): Promise<RfdiffusionResult> {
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
	const key = getApiKey();
	if (!key) return { ok: false, status: 401, message: NVIDIA_STATUS_MESSAGES[401] };

	const hotspots = (request.hotspotRes ?? []).map((s) => s.trim()).filter(Boolean);
	const payload: Record<string, unknown> = {
		contigs,
		diffusion_steps: steps,
		...(request.inputPdb?.trim() ? { input_pdb: request.inputPdb } : {}),
		...(hotspots.length > 0 ? { hotspot_res: hotspots } : {}),
	};

	const call = await postNvidiaNim(DESIGN_ENDPOINTS.rfdiffusion, payload, key, "rfdiffusion");
	if (!call.ok) return call;

	try {
		const data = JSON.parse(call.body) as Record<string, unknown>;
		const pdb = data.output_pdb;
		if (typeof pdb !== "string" || pdb.trim() === "") {
			return { ok: false, status: 200, message: "RFdiffusion returned a response without a PDB structure." };
		}
		return {
			ok: true,
			structure: { text: pdb, format: "pdb" },
			durationMs: call.durationMs,
		};
	} catch {
		return { ok: false, status: 200, message: "RFdiffusion returned an unreadable response." };
	}
}

/**
 * Designs amino acid sequences for a 3D protein backbone using NVIDIA's hosted ProteinMPNN NIM.
 * @param request Backbone PDB text and sampling settings.
 * @returns Designed sequences and scores, or an error object.
 */
export async function runProteinMpnn(request: ProteinMpnnRequest): Promise<ProteinMpnnResult> {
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
	const key = getApiKey();
	if (!key) return { ok: false, status: 401, message: NVIDIA_STATUS_MESSAGES[401] };

	const payload = {
		input_pdb: inputPdb,
		num_seq_per_target: numSeq,
		sampling_temp: [temp],
		use_soluble_model: Boolean(request.useSolubleModel),
		ca_only: Boolean(request.caOnly),
	};

	const call = await postNvidiaNim(DESIGN_ENDPOINTS.proteinmpnn, payload, key, "proteinmpnn");
	if (!call.ok) return call;

	try {
		const data = JSON.parse(call.body) as Record<string, unknown>;
		const mfasta = typeof data.mfasta === "string" ? data.mfasta : typeof data.fasta === "string" ? data.fasta : "";
		const parsed = parseMpnnFasta(mfasta);
		if (parsed.length === 0) {
			return { ok: false, status: 200, message: "ProteinMPNN returned no designed sequences." };
		}
		const scoreList = Array.isArray(data.scores) ? (data.scores as Record<string, unknown>[]) : [];
		const sequences = parsed.map((seq, idx) => {
			const extra = scoreList[idx];
			const score = seq.score ?? (typeof extra?.score === "number" ? extra.score : undefined);
			const seqRecovery = seq.seqRecovery ?? (typeof extra?.seq_recovery === "number" ? extra.seq_recovery : undefined);
			return {
				...seq,
				...(score !== undefined ? { score } : {}),
				...(seqRecovery !== undefined ? { seqRecovery } : {}),
			};
		});
		return {
			ok: true,
			sequences,
			rawFasta: mfasta,
			durationMs: call.durationMs,
		};
	} catch {
		return { ok: false, status: 200, message: "ProteinMPNN returned an unreadable response." };
	}
}

/**
 * Generates protein designs (structure and sequence together) with NVIDIA's hosted RFD4-Proteina NIM.
 * The NIM only takes mmCIF, with the design conditions written into the file, so the caller supplies that file.
 * @param request Task, annotated mmCIF input and number of replicates.
 * @returns Candidate designs with structures and sequences, or an error object.
 */
export async function runRfd4Proteina(request: Rfd4ProteinaRequest): Promise<Rfd4ProteinaResult> {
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
	const key = getApiKey();
	if (!key) return { ok: false, status: 401, message: NVIDIA_STATUS_MESSAGES[401] };

	const payload = {
		task: request.task,
		input: { format: "annotated_cif", file: { filename: "input.cif", content: cif } },
		sampling: { num_replicates: replicates },
	};

	const call = await postNvidiaNim(DESIGN_ENDPOINTS["rfd4-proteina"], payload, key, "rfd4-proteina");
	if (!call.ok) return call;

	try {
		const data = JSON.parse(call.body) as Record<string, unknown>;
		const rawDesigns = Array.isArray(data.designs) ? (data.designs as Record<string, unknown>[]) : [];
		const designs: ProteinaDesign[] = [];
		rawDesigns.forEach((entry, idx) => {
			const file = entry.structure as { content?: unknown } | null | undefined;
			const structureText = file && typeof file.content === "string" ? file.content : undefined;
			const sequence = typeof entry.sequence === "string" ? entry.sequence.trim() : undefined;
			if (!structureText && !sequence) return;
			designs.push({
				designId: typeof entry.design_id === "string" ? entry.design_id : `design_${idx + 1}`,
				...(sequence ? { sequence } : {}),
				...(structureText ? { structure: { text: structureText, format: "cif" as const } } : {}),
				...(entry.metrics && typeof entry.metrics === "object" ? { metrics: entry.metrics as Record<string, unknown> } : {}),
			});
		});
		if (designs.length === 0) {
			return { ok: false, status: 200, message: "RFD4-Proteina returned no designs." };
		}
		const warnings = Array.isArray(data.warnings)
			? data.warnings.filter((w): w is string => typeof w === "string")
			: undefined;
		return {
			ok: true,
			task: typeof data.task === "string" ? data.task : request.task,
			designs,
			...(warnings && warnings.length > 0 ? { warnings } : {}),
			durationMs: call.durationMs,
		};
	} catch {
		return { ok: false, status: 200, message: "RFD4-Proteina returned an unreadable response." };
	}
}
