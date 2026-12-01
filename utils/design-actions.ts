"use server";

import { DesignedSequence, parseMpnnFasta } from "./bio-formats";
import { NVIDIA_STATUS_MESSAGES, postNvidiaNim } from "./nvidia";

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
	/** Number of denoising steps (15-200, default 50). */
	diffusionSteps?: number;
};

/** Result of an RFdiffusion backbone generation run. */
export type RfdiffusionResult =
	| {
			ok: true;
			structure: { text: string; format: "pdb" };
			confidenceScore?: number;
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

/** Supported RFD4-Proteina generative task modes. */
export type ProteinaTask =
	| "generation"
	| "motif_scaffolding"
	| "small_molecule_binder"
	| "antibody_design"
	| "enzyme_design"
	| "partial_diffusion"
	| "inverse_folding";

/** Input parameters for an NVIDIA RFD4-Proteina co-design request. */
export type Rfd4ProteinaRequest = {
	/** Design task type. */
	task: ProteinaTask;
	/** Optional input structure in mmCIF format. */
	inputCif?: string;
	/** Optional contig or length specification passed in the input payload. */
	contigs?: string;
	/** Number of candidate replicates to generate (1-8, default 1). */
	numReplicates?: number;
};

/** One candidate design returned by RFD4-Proteina. */
export type ProteinaDesign = {
	/** Design identifier. */
	designId: string;
	/** Decoded amino acid sequence, when present. */
	sequence?: string;
	/** Generated coordinate structure, when present. */
	structure?: { text: string; format: "cif" | "pdb" };
	/** Aggregated design metrics, when present. */
	metrics?: Record<string, unknown>;
};

/** Result of an RFD4-Proteina generative run. */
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
	"partial_diffusion",
	"inverse_folding",
]);

function getApiKey(): string | null {
	return process.env.NVIDIA_API_KEY || null;
}

/**
 * Generates a de novo protein backbone or target binder with NVIDIA's hosted RFdiffusion NIM.
 * @param request Contigs, optional input PDB, hotspot residues, and diffusion steps.
 * @returns Generated PDB structure or an error object.
 */
export async function runRfdiffusion(request: RfdiffusionRequest): Promise<RfdiffusionResult> {
	const contigs = (request?.contigs ?? "").trim();
	if (!contigs || contigs.length > 500) {
		return { ok: false, status: 400, message: "Provide a valid contigs string (for example 80-120)." };
	}
	const steps = request.diffusionSteps ?? 50;
	if (!Number.isInteger(steps) || steps < 15 || steps > 200) {
		return { ok: false, status: 400, message: "diffusionSteps must be an integer from 15 to 200." };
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
		const pdb = data.output_pdb ?? data.pdb ?? data.structure;
		if (typeof pdb !== "string" || pdb.trim() === "") {
			return { ok: false, status: 200, message: "RFdiffusion returned a response without a PDB structure." };
		}
		const score = typeof data.confidence_score === "number" ? data.confidence_score : undefined;
		return {
			ok: true,
			structure: { text: pdb, format: "pdb" },
			...(score !== undefined ? { confidenceScore: score } : {}),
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
	const inputPdb = (request?.inputPdb ?? "").trim();
	if (!inputPdb) {
		return { ok: false, status: 400, message: "Provide a backbone PDB structure for ProteinMPNN." };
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
 * Co-generates protein sequences and all-atom structures with NVIDIA's hosted RFD4-Proteina NIM.
 * @param request Generative task, optional mmCIF conditioning input, and sampling replicates.
 * @returns Candidate designs with structures and decoded sequences, or an error object.
 */
export async function runRfd4Proteina(request: Rfd4ProteinaRequest): Promise<Rfd4ProteinaResult> {
	if (!request || !PROTEINA_TASKS.has(request.task)) {
		return { ok: false, status: 400, message: "Unknown RFD4-Proteina task." };
	}
	const replicates = request.numReplicates ?? 1;
	if (!Number.isInteger(replicates) || replicates < 1 || replicates > 8) {
		return { ok: false, status: 400, message: "numReplicates must be an integer from 1 to 8." };
	}
	const key = getApiKey();
	if (!key) return { ok: false, status: 401, message: NVIDIA_STATUS_MESSAGES[401] };

	const inputPayload: Record<string, unknown> = {};
	if (request.contigs?.trim()) inputPayload.contigs = request.contigs.trim();

	const payload: Record<string, unknown> = {
		task: request.task,
		...(request.inputCif?.trim() ? { input_cif: request.inputCif } : {}),
		...(Object.keys(inputPayload).length > 0 ? { input: inputPayload } : { input: {} }),
		sampling: {
			num_replicates: replicates,
			batch_size: 1,
		},
	};

	const call = await postNvidiaNim(DESIGN_ENDPOINTS["rfd4-proteina"], payload, key, "rfd4-proteina", {
		"X-Include-Runtime-Metrics": "false",
	});
	if (!call.ok) return call;

	try {
		const data = JSON.parse(call.body) as Record<string, unknown>;
		const rawOutputs = Array.isArray(data.outputs) ? (data.outputs as Record<string, unknown>[]) : [];
		const designs: ProteinaDesign[] = [];
		rawOutputs.forEach((entry, idx) => {
			const structureText = typeof entry.structure === "string" ? entry.structure : undefined;
			const sequence = typeof entry.sequence === "string" ? entry.sequence.trim() : undefined;
			if (!structureText && !sequence) return;
			const format: "cif" | "pdb" = structureText?.trimStart().startsWith("data_") ? "cif" : "pdb";
			designs.push({
				designId: typeof entry.design_id === "string" ? entry.design_id : `design_${idx + 1}`,
				...(sequence ? { sequence } : {}),
				...(structureText ? { structure: { text: structureText, format } } : {}),
				...(entry.aggregated_metrics && typeof entry.aggregated_metrics === "object"
					? { metrics: entry.aggregated_metrics as Record<string, unknown> }
					: {}),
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
