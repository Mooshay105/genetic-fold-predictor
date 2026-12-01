"use server";

import { randomUUID } from "node:crypto";
import { exportBoltzYaml } from "./bio-formats";
import { expandChainCopies, makeInput } from "./chains";
import { normalizeConfidence, parseResidues } from "./confidence";
import {
	API_MAX_CHAIN_LENGTH,
	API_MAX_CHAINS,
	exceedsApiLimits,
	readChains,
	readConstraints,
	readOptions,
} from "./fold-server-api";
import {
	CloudModel,
	MODEL_LABELS,
	PredictionModel,
	isCloudModel,
	isPredictionModel,
	validateChainsForModel,
} from "./models";
import { fetchColabfoldMsa } from "./msa";
import { NVIDIA_STATUS_MESSAGES, fetchNvidiaMsa, limitMsaDatabases, postNvidiaNim } from "./nvidia";
import {
	ConfidenceMetrics,
	Constraint,
	PredictionInput,
	PredictionOptions,
	RunProvenance,
	StructureModel,
} from "./types";

/** Structure prediction models the app can call. */
export type Model = PredictionModel;

/** A predicted structure file. */
export type Structure = {
	/** Full file contents. */
	text: string;
	/** File format, used for parsing and the download extension. */
	format: "pdb" | "cif";
};

/** Result of a prediction: the structure (plus all ranked models, confidence & provenance), or why it failed. */
export type PredictionResult =
	| {
			ok: true;
			structure: Structure;
			models?: StructureModel[];
			confidence?: ConfidenceMetrics;
			provenance?: RunProvenance;
	  }
	| { ok: false; status: number; message: string };

const ENDPOINTS: Record<CloudModel, string> = {
	boltz2: "https://health.api.nvidia.com/v1/biology/mit/boltz2/predict",
	openfold3: "https://health.api.nvidia.com/v1/biology/openfold/openfold3/predict",
};

/** Most recycling steps NVIDIA's hosted Boltz-2 accepts; fold-server allows more. */
const NVIDIA_MAX_RECYCLING_STEPS = 6;

function buildOpenFoldMolecule(input: PredictionInput): Record<string, unknown> {
	if (input.type === "ligand") {
		const fmt = input.ligandFormat ?? "smiles";
		return {
			type: "ligand",
			id: input.id,
			...(fmt === "ccd" ? { ccd: input.sequence } : { smiles: input.sequence }),
			output_format: "pdb",
		};
	}
	return {
		type: input.type,
		sequence: input.sequence,
		id: input.id,
		...(input.msa ? { msa: limitMsaDatabases(input.msa) } : {}),
		output_format: "pdb",
	};
}

function buildBody(
	model: CloudModel,
	inputs: PredictionInput[],
	options?: PredictionOptions,
	constraints?: Constraint[],
) {
	if (model === "openfold3") {
		const requestId = randomUUID().slice(0, 8);
		return {
			request_id: requestId,
			inputs: [
				{
					input_id: requestId,
					molecules: inputs.map(buildOpenFoldMolecule),
					output_format: "pdb",
				},
			],
		};
	}

	const polymers = inputs
		.filter((input) => input.type !== "ligand")
		.map((input) => ({
			id: input.id,
			molecule_type: input.type,
			sequence: input.sequence,
			...(input.cyclic ? { cyclic: true } : {}),
			...(input.modifications && input.modifications.length > 0
				? {
						modifications: input.modifications.map((m) => ({
							position: m.position,
							ccd: m.ccd,
						})),
					}
				: {}),
			...(input.msa ? { msa: limitMsaDatabases(input.msa) } : {}),
		}));

	const ligands = inputs
		.filter((input) => input.type === "ligand")
		.map((input) => {
			const fmt = input.ligandFormat ?? "smiles";
			return {
				id: input.id,
				...(fmt === "ccd" ? { ccd: input.sequence } : { smiles: input.sequence }),
				...(input.predictAffinity ? { predict_affinity: true } : {}),
			};
		});

	const apiConstraints = (constraints ?? []).map((c) => {
		if (c.type === "pocket") {
			return {
				constraint_type: "pocket",
				binder: c.binder,
				contacts: c.contacts.map(([id, residue_index]) => ({ id, residue_index })),
				...(c.maxDistance !== undefined ? { max_distance: c.maxDistance } : {}),
				...(c.force ? { force: true } : {}),
			};
		}
		return {
			constraint_type: "bond",
			atoms: [
				{ id: c.atom1[0], residue_index: c.atom1[1], atom_name: c.atom1[2] },
				{ id: c.atom2[0], residue_index: c.atom2[1], atom_name: c.atom2[2] },
			],
		};
	});

	const diffusionSamples = Math.min(5, Math.max(1, options?.diffusionSamples ?? 1));
	return {
		polymers,
		...(ligands.length > 0 ? { ligands } : {}),
		...(apiConstraints.length > 0 ? { constraints: apiConstraints } : {}),
		recycling_steps: Math.min(NVIDIA_MAX_RECYCLING_STEPS, Math.max(1, options?.recyclingSteps ?? 3)),
		sampling_steps: options?.samplingSteps ?? 50,
		diffusion_samples: diffusionSamples,
		...(options?.stepScale !== undefined ? { step_scale: options.stepScale } : {}),
		...(options?.usePotentials !== undefined ? { without_potentials: !options.usePotentials } : {}),
		output_format: "mmcif",
	};
}

function indexedMetric(container: Record<string, unknown>, key: string, index: number): unknown {
	const value = container[key];
	if (Array.isArray(value)) return value[index];
	return index === 0 ? value : undefined;
}

function readModels(model: CloudModel, json: unknown): StructureModel[] {
	const data = (json ?? {}) as Record<string, unknown>;
	if (model === "openfold3") {
		const outputs = data.outputs as { structures_with_scores?: Record<string, unknown>[] }[] | undefined;
		const list = outputs?.[0]?.structures_with_scores ?? [];
		const models: StructureModel[] = [];
		list.forEach((entry, index) => {
			const text = entry?.structure;
			if (typeof text !== "string" || text === "") return;
			const scores = (entry.scores && typeof entry.scores === "object" ? entry.scores : entry) as Record<string, unknown>;
			const residues = parseResidues(text, "pdb");
			const confidence = normalizeConfidence(scores, undefined, residues.length > 0 ? residues : undefined);
			models.push({
				index,
				text,
				format: "pdb",
				...(Object.keys(confidence).length > 0 ? { confidence } : {}),
			});
		});
		if (models.length === 0) throw new Error("empty structure");
		return models;
	}

	const structures = (data.structures as Record<string, unknown>[] | undefined) ?? [];
	const models: StructureModel[] = [];
	const affinityRaw =
		(data.affinities && typeof data.affinities === "object"
			? Object.values(data.affinities as Record<string, Record<string, unknown>>)[0]
			: undefined) ?? (data.affinity as Record<string, unknown> | undefined);

	structures.forEach((entry, index) => {
		const text = entry?.structure;
		if (typeof text !== "string" || text === "") return;
		const rawMetrics: Record<string, unknown> = {
			confidence_score: entry.confidence_score ?? indexedMetric(data, "confidence_scores", index),
			ptm: entry.ptm ?? indexedMetric(data, "ptm", index) ?? indexedMetric(data, "ptm_scores", index),
			iptm: entry.iptm ?? indexedMetric(data, "iptm", index) ?? indexedMetric(data, "iptm_scores", index),
			ligand_iptm: entry.ligand_iptm ?? indexedMetric(data, "ligand_iptm", index) ?? indexedMetric(data, "ligand_iptm_scores", index),
			protein_iptm: entry.protein_iptm ?? indexedMetric(data, "protein_iptm", index) ?? indexedMetric(data, "protein_iptm_scores", index),
			complex_plddt: entry.complex_plddt ?? indexedMetric(data, "complex_plddt", index) ?? indexedMetric(data, "complex_plddt_scores", index),
			complex_iplddt: entry.complex_iplddt ?? indexedMetric(data, "complex_iplddt", index) ?? indexedMetric(data, "complex_iplddt_scores", index),
			complex_pde: entry.complex_pde ?? indexedMetric(data, "complex_pde", index) ?? indexedMetric(data, "complex_pde_scores", index),
			chains_ptm: entry.chains_ptm ?? indexedMetric(data, "chains_ptm", index),
			pair_chains_iptm: entry.pair_chains_iptm ?? indexedMetric(data, "pair_chains_iptm", index),
			pae: entry.pae ?? indexedMetric(data, "pae", index),
		};
		const residues = parseResidues(text, "cif");
		const confidence = normalizeConfidence(rawMetrics, affinityRaw, residues.length > 0 ? residues : undefined);
		models.push({
			index,
			text,
			format: "cif",
			...(Object.keys(confidence).length > 0 ? { confidence } : {}),
		});
	});
	if (models.length === 0) throw new Error("empty structure");
	return models;
}

/**
 * Sends chains (polymers and ligands) to a structure prediction model on NVIDIA's hosted API
 * and returns all ranked structures with confidence metrics and provenance.
 * @param model Target cloud prediction model.
 * @param predictionInputs Molecule chains to fold.
 * @param predictionOptions Optional inference hyperparameters and MSA mode.
 * @param predictionConstraints Optional pocket/bond constraints (Boltz-2).
 * @returns Ranked structures with confidence metrics and provenance, or an error object.
 */
export async function predictStructure(
	model: Model,
	predictionInputs: PredictionInput[],
	predictionOptions?: PredictionOptions,
	predictionConstraints?: Constraint[],
): Promise<PredictionResult> {
	if (!isCloudModel(model)) {
		const message = isPredictionModel(model)
			? `${MODEL_LABELS[model]} is only available on a local fold-server.`
			: "Unknown model.";
		return { ok: false, status: 400, message };
	}
	const parsed = readChains(predictionInputs);
	if (!parsed.ok) {
		return { ok: false, status: 400, message: parsed.message };
	}
	const parsedOptions = readOptions(predictionOptions);
	if (!parsedOptions.ok) {
		return { ok: false, status: 400, message: parsedOptions.message };
	}
	const parsedConstraints = readConstraints(predictionConstraints);
	if (!parsedConstraints.ok) {
		return { ok: false, status: 400, message: parsedConstraints.message };
	}
	const compatibilityError = validateChainsForModel(model, parsed.chains);
	if (compatibilityError) {
		return { ok: false, status: 400, message: compatibilityError };
	}
	if (exceedsApiLimits(parsed.chains)) {
		return {
			ok: false,
			status: 400,
			message: `NVIDIA's API accepts at most ${API_MAX_CHAINS} chains of up to ${API_MAX_CHAIN_LENGTH} letters each.`,
		};
	}

	const key = process.env.NVIDIA_API_KEY;
	if (!key) {
		console.error("Prediction: NVIDIA_API_KEY is not set");
		return { ok: false, status: 401, message: NVIDIA_STATUS_MESSAGES[401] };
	}

	const options = parsedOptions.options;
	const constraints = parsedConstraints.constraints;
	const built = parsed.chains.map((chain) =>
		makeInput(chain.type, chain.sequence, chain.id, {
			copies: chain.copies,
			cyclic: chain.cyclic,
			ligandFormat: chain.ligandFormat,
			predictAffinity: chain.predictAffinity,
			modifications: chain.modifications,
			customMsa: chain.customMsa,
		}),
	);

	const requestStart = Date.now();
	const colabfoldCache = new Map<string, string>();
	const nvidiaMsaCache = new Map<string, Record<string, { a3m: { alignment: string; format: "a3m" } }>>();
	let usedCustomMsa = false;
	let usedServerMsa = false;
	let usedNvidiaMsa = false;

	for (const input of built) {
		if (input.type !== "protein") continue;
		if (input.customMsa) {
			usedCustomMsa = true;
			continue;
		}
		if (options?.msaMode === "nvidia") {
			let alignments = nvidiaMsaCache.get(input.sequence);
			if (!alignments) {
				const msaResult = await fetchNvidiaMsa(input.sequence, key, requestStart);
				if (!msaResult.ok) {
					return {
						ok: false,
						status: msaResult.status,
						message: `NVIDIA MSA Search failed: ${msaResult.message}`,
					};
				}
				alignments = msaResult.alignments;
				nvidiaMsaCache.set(input.sequence, alignments);
			}
			input.msa = alignments;
			usedNvidiaMsa = true;
		} else if (options?.msaMode === "server") {
			let a3m = colabfoldCache.get(input.sequence);
			if (!a3m) {
				try {
					a3m = await fetchColabfoldMsa(input.sequence);
					colabfoldCache.set(input.sequence, a3m);
				} catch (error) {
					const msg = error instanceof Error ? error.message : "Could not build MSA.";
					return { ok: false, status: 502, message: `MSA generation failed: ${msg}` };
				}
			}
			input.msa = { main_db: { a3m: { alignment: a3m, format: "a3m" } } };
			usedServerMsa = true;
		}
	}

	const expanded = expandChainCopies(built);
	const started = Date.now();
	const call = await postNvidiaNim(
		ENDPOINTS[model],
		buildBody(model, expanded, options, constraints),
		key,
		model,
		undefined,
		requestStart,
	);
	if (!call.ok) return call;

	try {
		const models = readModels(model, JSON.parse(call.body));
		const top = models[0];
		const msaMode: RunProvenance["msaMode"] = usedNvidiaMsa
			? "nvidia"
			: usedServerMsa
				? "server"
				: usedCustomMsa
					? "custom"
					: "single";
		const provenance: RunProvenance = {
			model,
			backend: "nvidia-cloud",
			timestamp: new Date().toISOString(),
			durationMs: Date.now() - started,
			msaMode,
			...(options ? { options } : {}),
			yaml: exportBoltzYaml({
				chains: built,
				msaServer: usedServerMsa || usedNvidiaMsa,
				constraints,
			}),
		};
		return {
			ok: true,
			structure: { text: top.text, format: top.format },
			models,
			...(top.confidence ? { confidence: top.confidence } : {}),
			provenance,
		};
	} catch (error) {
		console.error(`Prediction (${model}): unexpected response`, error, call.body.slice(0, 500));
		return { ok: false, status: 200, message: "The model returned a response without a structure." };
	}
}
