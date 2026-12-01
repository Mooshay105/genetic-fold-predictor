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
import { fetchColabfoldMsa } from "./msa";
import {
	ConfidenceMetrics,
	Constraint,
	PredictionInput,
	PredictionOptions,
	RunProvenance,
	StructureModel,
} from "./types";

/** Structure prediction models the app can call. */
export type Model = "boltz2" | "openfold3";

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

const ENDPOINTS: Record<Model, string> = {
	boltz2: "https://health.api.nvidia.com/v1/biology/mit/boltz2/predict",
	openfold3: "https://health.api.nvidia.com/v1/biology/openfold/openfold3/predict",
};

/** Most recycling steps NVIDIA's hosted Boltz-2 accepts; fold-server allows more. */
const NVIDIA_MAX_RECYCLING_STEPS = 6;

const STATUS_ENDPOINT = "https://api.nvcf.nvidia.com/v2/nvcf/pexec/status/";

/** Seconds NVIDIA holds each request open before answering 202 and leaving us to poll. */
const POLL_SECONDS = 60;

/** Total time to wait for a prediction, kept under the page's `maxDuration` of 300 s. */
const DEADLINE_MS = 280_000;

/** Friendly explanations for HTTP statuses the NVIDIA API returns. */
const STATUS_MESSAGES: Record<number, string> = {
	401: "The server's NVIDIA API key is missing or was rejected.",
	402: "The NVIDIA account is out of credits.",
	403: "The NVIDIA API key is not allowed to use this model.",
	404: "The model was not found on NVIDIA's API.",
	422: "The model rejected the input.",
	429: "Too many requests to NVIDIA right now. Wait a moment and try again.",
	500: "NVIDIA's service had an internal error. Try again later, or switch model.",
	503: "The model is unavailable right now. Try again later, or switch model.",
	504: "The model timed out. Try fewer or shorter chains.",
};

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
		...(input.msa ? { msa: input.msa } : {}),
		output_format: "pdb",
	};
}

function buildBody(
	model: Model,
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
			...(input.msa ? { msa: input.msa } : {}),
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

function readModels(model: Model, json: unknown): StructureModel[] {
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
	const affinityRaw = (data.affinities && typeof data.affinities === "object"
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

function summarise(detail: string): string {
	const [head] = detail.split(/\s*Traceback \(most recent call last\)/);
	const clean = head.replace(/\s+/g, " ").trim();
	return clean.length > 200 ? `${clean.slice(0, 197)}...` : clean;
}

function rawDetail(body: string): string {
	try {
		const json = JSON.parse(body);
		const detail = json.detail ?? json.message ?? json.error ?? json.title;
		if (typeof detail === "string") return detail;
		if (Array.isArray(detail)) {
			return detail
				.map((item) => (typeof item === "string" ? item : (item?.msg ?? JSON.stringify(item))))
				.join("; ");
		}
		if (detail !== undefined) return JSON.stringify(detail);
	} catch {}
	return body.trim();
}

/**
 * Sends chains (polymers and ligands) to a structure prediction model on NVIDIA's hosted API
 * and returns all ranked structures with confidence metrics and provenance.
 */
export async function predictStructure(
	model: Model,
	predictionInputs: PredictionInput[],
	predictionOptions?: PredictionOptions,
	predictionConstraints?: Constraint[],
): Promise<PredictionResult> {
	if (model !== "boltz2" && model !== "openfold3") {
		return { ok: false, status: 400, message: "Unknown model." };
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
		return { ok: false, status: 401, message: STATUS_MESSAGES[401] };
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

	// Optionally fetch real MSAs from ColabFold MMseqs2 server for protein chains without a custom MSA
	const msaCache = new Map<string, string>();
	let usedCustomMsa = false;
	let usedServerMsa = false;
	for (const input of built) {
		if (input.type !== "protein") continue;
		if (input.customMsa) {
			usedCustomMsa = true;
			continue;
		}
		if (options?.msaMode === "server") {
			let a3m = msaCache.get(input.sequence);
			if (!a3m) {
				try {
					a3m = await fetchColabfoldMsa(input.sequence);
					msaCache.set(input.sequence, a3m);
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

	const headers = {
		Authorization: `Bearer ${key}`,
		Accept: "application/json",
		"Content-Type": "application/json",
		"NVCF-POLL-SECONDS": String(POLL_SECONDS),
	};
	const started = Date.now();

	let response: Response;
	try {
		response = await fetch(ENDPOINTS[model], {
			method: "POST",
			headers,
			body: JSON.stringify(buildBody(model, expanded, options, constraints)),
		});
		while (response.status === 202) {
			const requestId = response.headers.get("nvcf-reqid");
			if (!requestId) break;
			if (Date.now() - started + POLL_SECONDS * 1000 > DEADLINE_MS) {
				console.error(`Prediction (${model}): gave up waiting for ${requestId}`);
				return { ok: false, status: 504, message: STATUS_MESSAGES[504] };
			}
			response = await fetch(`${STATUS_ENDPOINT}${requestId}`, { headers });
		}
	} catch (error) {
		console.error(`Prediction (${model}): request failed`, error);
		return { ok: false, status: 0, message: "Could not reach the NVIDIA API." };
	}

	const body = await response.text();

	if (response.status !== 200) {
		const detail = summarise(rawDetail(body));
		console.error(
			`Prediction (${model}): HTTP ${response.status} ${response.statusText}: ${rawDetail(body).slice(0, 2000)}`,
		);
		const summary = STATUS_MESSAGES[response.status] ?? `The model returned HTTP ${response.status}.`;
		return {
			ok: false,
			status: response.status,
			message: detail && !summary.includes(detail) ? `${summary} (${detail})` : summary,
		};
	}

	try {
		const models = readModels(model, JSON.parse(body));
		const top = models[0];
		const provenance: RunProvenance = {
			model,
			backend: "nvidia-cloud",
			timestamp: new Date().toISOString(),
			durationMs: Date.now() - started,
			msaMode: usedServerMsa ? "server" : usedCustomMsa ? "custom" : "single",
			...(options ? { options } : {}),
			yaml: exportBoltzYaml({
				chains: built,
				msaServer: usedServerMsa,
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
		console.error(`Prediction (${model}): unexpected response`, error, body.slice(0, 500));
		return { ok: false, status: 200, message: "The model returned a response without a structure." };
	}
}
