import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { normalizeConfidence, parseResidues } from "../../utils/confidence";
import { JobChain, wantsMsaServer } from "../../utils/fold-server-api";
import { LOCAL_ENGINES, LocalEngine, MODEL_LABELS, validateChainsForModel } from "../../utils/models";
import { Constraint, PredictionOptions, StructureModel } from "../../utils/types";
import {
	BoltzOptions,
	BoltzRunResult,
	LOG_TAIL,
	Runner,
	boltzRunner,
	limitMemory,
	outputTail,
	parseBoltzProgress,
	shebangInterpreter,
} from "./boltz";
import { canRun } from "./config";
import { ESMFOLD_HF_BIN, ESMFOLD_HF_MODEL, ESMFOLD_HF_REVISION } from "./esmfold-wrapper";
import { parseNpz } from "./npz";

/** Configured CLI executable name or path for each local fold-server engine. */
export type EngineCommands = {
	/** Executable for Boltz-2 and Boltz-1 (default `"boltz"`). */
	boltz: string;
	/** Executable for Chai-1 (default `"chai-lab"`). */
	chai1: string;
	/** Executable for Protenix (default `"protenix"`). */
	protenix: string;
	/** Executable for OpenFold3 (default `"run_openfold"`). */
	openfold3: string;
	/** Executable for ESMFold (default `"esm-fold"`). */
	esmfold: string;
	/** Executable for AlphaFold3 (default `"alphafold3"`). */
	alphafold3: string;
};

/** Availability report for one local engine. */
export type EngineAvailability = {
	/** Configured command name or path. */
	command: string;
	/** Whether the command was found on disk or `PATH`. */
	found: boolean;
};

/** Configuration for `multiEngineRunner`. */
export type MultiEngineOptions = Omit<BoltzOptions, "command"> & {
	/** Executable names or paths for every supported local engine. */
	commands: EngineCommands;
};

/** Default CLI command names for all supported local engines. */
export const DEFAULT_ENGINE_COMMANDS: EngineCommands = {
	boltz: "boltz",
	chai1: "chai-lab",
	protenix: "protenix",
	openfold3: "run_openfold",
	esmfold: "esm-fold",
	alphafold3: "alphafold3",
};

const INSTALL_HINTS: Record<LocalEngine, string> = {
	boltz2: 'Install Boltz with "pip install boltz==2.2.1 torch==2.6.0" or pass --boltz.',
	boltz1: 'Install Boltz with "pip install boltz==2.2.1 torch==2.6.0" or pass --boltz.',
	chai1: 'Install Chai-1 with "pip install chai_lab==0.6.1 torch==2.6.0" or pass --chai.',
	protenix: 'Install Protenix with "pip install protenix==1.1.0 torch==2.7.1" or pass --protenix.',
	openfold3: 'Install OpenFold3 (run_openfold) or pass --openfold3.',
	esmfold: 'Install ESMFold with "fold-server engines install esmfold" or pass --esmfold.',
	alphafold3: "Install AlphaFold3 with your approved weights or pass --alphafold3.",
};

const ABORT_KILL_MS = 5_000;

/**
 * Returns the configured CLI executable for a given local engine.
 * @param engine Local engine identifier.
 * @param commands Configured engine command map.
 * @returns Executable name or path.
 */
export function commandForEngine(engine: LocalEngine, commands: EngineCommands): string {
	if (engine === "boltz2" || engine === "boltz1") return commands.boltz;
	return commands[engine];
}

/**
 * Probes which local engines are installed and runnable on this host.
 * @param commands Configured CLI command names or paths.
 * @param probe Optional custom availability check for tests.
 * @returns List of available engines and a per-engine status map.
 */
export function detectEngines(
	commands: EngineCommands,
	probe: (command: string) => boolean = canRun,
): { available: LocalEngine[]; status: Record<LocalEngine, EngineAvailability> } {
	const cache = new Map<string, boolean>();
	const check = (cmd: string) => {
		if (!cache.has(cmd)) cache.set(cmd, probe(cmd));
		return cache.get(cmd) ?? false;
	};
	const status = {} as Record<LocalEngine, EngineAvailability>;
	const available: LocalEngine[] = [];
	for (const engine of LOCAL_ENGINES) {
		const command = commandForEngine(engine, commands);
		const found = check(command);
		status[engine] = { command, found };
		if (found) available.push(engine);
	}
	return { available, status };
}

/**
 * Explains why a local engine executable could not be started.
 * @param engine Local engine identifier.
 * @param command Configured command name or path.
 * @returns Actionable error message.
 */
export function missingEngineMessage(engine: LocalEngine, command: string): string {
	if (command.includes("/") && existsSync(command)) {
		const interpreter = shebangInterpreter(command);
		if (interpreter && !existsSync(interpreter)) {
			return `"${command}" exists, but the Python it starts (${interpreter}) does not. Recreate the venv where it now lives.`;
		}
	}
	return `Could not find "${command}" for ${MODEL_LABELS[engine]}. ${INSTALL_HINTS[engine]}`;
}

function allocateChainIds(chain: JobChain, count: number, used: Set<string>): string[] {
	if (count === 1 && !used.has(chain.id)) {
		used.add(chain.id);
		return [chain.id];
	}
	const ids: string[] = [];
	for (let i = 0; ids.length < count && i < 52; i++) {
		const letter = i < 26 ? String.fromCharCode(65 + i) : String.fromCharCode(97 + i - 26);
		if (used.has(letter)) continue;
		used.add(letter);
		ids.push(letter);
	}
	return ids;
}

function applyInlineModifications(chain: JobChain): string {
	if (!chain.modifications || chain.modifications.length === 0) return chain.sequence;
	const modByPos = new Map<number, string>();
	for (const mod of chain.modifications) modByPos.set(mod.position, mod.ccd);
	let result = "";
	for (let i = 0; i < chain.sequence.length; i++) {
		const ccd = modByPos.get(i + 1);
		result += ccd ? `(${ccd})` : chain.sequence[i];
	}
	return result;
}

/**
 * Formats chains into Chai-1's typed FASTA format (`>protein|name=...`, `>ligand|name=...`).
 * @param chains Job chains to serialize.
 * @returns Typed FASTA text for `chai-lab fold`.
 */
export function toChaiFasta(chains: JobChain[]): string {
	const lines: string[] = [];
	let seqIndex = 0;
	for (const chain of chains) {
		const copies = Math.max(1, chain.copies ?? 1);
		const seq = chain.type === "ligand" ? chain.sequence : applyInlineModifications(chain);
		for (let c = 0; c < copies; c++) {
			const label = copies === 1 ? chain.id : `${chain.id}_${c + 1}`;
			lines.push(`>${chain.type}|name=${label || `chain_${seqIndex + 1}`}`);
			lines.push(seq);
			seqIndex++;
		}
	}
	return `${lines.join("\n")}\n`;
}

/**
 * Builds CLI arguments for `chai-lab fold`.
 * @param fastaPath Input typed FASTA file path.
 * @param outDir Output directory path.
 * @param options Server engine options.
 * @param jobOptions Optional per-job prediction options.
 * @returns Argument vector for `chai-lab`.
 */
export function chaiArgs(
	fastaPath: string,
	outDir: string,
	options: Pick<MultiEngineOptions, "accelerator" | "msaServer" | "msaServerUrl">,
	jobOptions?: PredictionOptions,
): string[] {
	const useMsa = wantsMsaServer(jobOptions?.msaMode, options.msaServer, "chai1");
	const args = [
		"fold",
		"--num-trunk-recycles",
		String(jobOptions?.recyclingSteps ?? 3),
		"--num-diffn-samples",
		String(jobOptions?.diffusionSamples ?? 1),
	];
	if (jobOptions?.samplingSteps !== undefined) {
		args.push("--num-diffn-timesteps", String(jobOptions.samplingSteps));
	}
	if (jobOptions?.seed !== undefined) {
		args.push("--seed", String(jobOptions.seed));
	}
	if (options.accelerator === "cpu") {
		args.push("--device", "cpu");
	}
	if (useMsa) {
		if (!options.msaServerUrl) throw new Error("Server MSA requires an admin-configured URL.");
		args.push("--use-msa-server", "--msa-server-url", options.msaServerUrl);
	}
	args.push(fastaPath, outDir);
	return args;
}

/**
 * Formats chains and covalent bond constraints into ByteDance Protenix's inference JSON schema.
 * @param name Job identifier.
 * @param chains Job chains to serialize.
 * @param constraints Optional covalent bond constraints.
 * @returns Pretty-printed JSON string.
 */
export function toProtenixJson(name: string, chains: JobChain[], constraints?: Constraint[]): string {
	const sequences: Record<string, unknown>[] = [];
	const entityIndexByChainId = new Map<string, number>();

	chains.forEach((chain, idx) => {
		const count = Math.max(1, chain.copies ?? 1);
		entityIndexByChainId.set(chain.id, idx + 1);
		if (chain.type === "protein") {
			sequences.push({
				proteinChain: {
					sequence: chain.sequence,
					count,
					...(chain.modifications && chain.modifications.length > 0
						? {
								modifications: chain.modifications.map((m) => ({
									ptmPosition: m.position,
									ptmType: `CCD_${m.ccd}`,
								})),
							}
						: {}),
				},
			});
		} else if (chain.type === "dna") {
			sequences.push({ dnaSequence: { sequence: chain.sequence, count } });
		} else if (chain.type === "rna") {
			sequences.push({ rnaSequence: { sequence: chain.sequence, count } });
		} else {
			const fmt = chain.ligandFormat ?? "smiles";
			sequences.push({
				ligand: {
					ligand: fmt === "ccd" ? `CCD_${chain.sequence}` : chain.sequence,
					count,
				},
			});
		}
	});

	const covalentBonds = (constraints ?? [])
		.filter((c) => c.type === "bond")
		.map((c) => ({
			entity1: entityIndexByChainId.get(c.atom1[0]) ?? 1,
			copy1: 1,
			position1: c.atom1[1],
			atom1: c.atom1[2],
			entity2: entityIndexByChainId.get(c.atom2[0]) ?? 1,
			copy2: 1,
			position2: c.atom2[1],
			atom2: c.atom2[2],
		}));

	return JSON.stringify(
		[
			{
				name,
				sequences,
				...(covalentBonds.length > 0 ? { covalent_bonds: covalentBonds } : {}),
			},
		],
		null,
		2,
	);
}

/**
 * Builds CLI arguments for `protenix pred`. Protenix runs with its own recycling and diffusion
 * settings, because the workbench always sends starting values for those that are weaker than
 * Protenix's defaults, and it has no documented flag for the number of samples. Only the seed is passed.
 * @param jsonPath Input JSON file path.
 * @param outDir Output directory path.
 * @param options Server engine options.
 * @param jobOptions Optional per-job prediction options.
 * @returns Argument vector for `protenix`.
 */
export function protenixArgs(
	jsonPath: string,
	outDir: string,
	options: Pick<MultiEngineOptions, "msaServer">,
	jobOptions?: PredictionOptions,
): string[] {
	const useMsa = wantsMsaServer(jobOptions?.msaMode, options.msaServer, "protenix");
	const args = ["pred", "-i", jsonPath, "-o", outDir, "--use_msa", useMsa ? "true" : "false"];
	if (jobOptions?.seed !== undefined) {
		args.push("--seeds", String(jobOptions.seed));
	}
	return args;
}

/**
 * Formats chains into OpenFold3's `run_openfold predict` query JSON schema.
 * @param id Query identifier.
 * @param chains Job chains to serialize.
 * @param useMsaServer Whether OpenFold3 should use MSAs.
 * @param msaPaths Optional per-chain custom MSA file paths.
 * @returns Pretty-printed JSON string.
 */
export function toOpenFold3Json(
	id: string,
	chains: JobChain[],
	useMsaServer: boolean,
	msaPaths: Record<string, string> = {},
): string {
	const used = new Set<string>();
	const entries = chains.map((chain) => {
		const count = Math.max(1, chain.copies ?? 1);
		const ids = allocateChainIds(chain, count, used);
		if (chain.type === "ligand") {
			const fmt = chain.ligandFormat ?? "smiles";
			return {
				molecule_type: "ligand",
				chain_ids: ids,
				...(fmt === "ccd" ? { ccd_codes: [chain.sequence] } : { smiles: chain.sequence }),
			};
		}
		return {
			molecule_type: chain.type,
			chain_ids: ids,
			sequence: chain.sequence,
			...(msaPaths[chain.id] ? { main_msa_file_paths: [msaPaths[chain.id]] } : {}),
		};
	});

	return JSON.stringify(
		{
			queries: {
				[id]: {
					chains: entries,
					use_msas: useMsaServer || Object.keys(msaPaths).length > 0,
				},
			},
		},
		null,
		2,
	);
}

/**
 * Builds CLI arguments for `run_openfold predict`. The seed cannot be set per job, so it is not passed.
 * @param jsonPath Input query JSON path.
 * @param outDir Output directory path.
 * @param options Server engine options.
 * @param jobOptions Optional per-job prediction options.
 * @returns Argument vector for `run_openfold`.
 */
export function openfold3Args(
	jsonPath: string,
	outDir: string,
	options: Pick<MultiEngineOptions, "msaServer">,
	jobOptions?: PredictionOptions,
): string[] {
	const useMsa = wantsMsaServer(jobOptions?.msaMode, options.msaServer, "openfold3");
	const args = ["predict", "--query-json", jsonPath, "--output-dir", outDir];
	args.push(`--use-msa-server=${useMsa ? "True" : "False"}`);
	if (jobOptions?.diffusionSamples !== undefined) {
		args.push("--num-diffusion-samples", String(jobOptions.diffusionSamples));
	}
	return args;
}

/**
 * Formats protein chains into a FASTA file for `esm-fold` (joining multiple chains with `:`).
 * @param id Sequence header identifier.
 * @param chains Protein chains to serialize.
 * @returns FASTA text.
 */
export function toEsmFoldFasta(id: string, chains: JobChain[]): string {
	const sequences: string[] = [];
	for (const chain of chains) {
		const count = Math.max(1, chain.copies ?? 1);
		for (let i = 0; i < count; i++) sequences.push(chain.sequence);
	}
	return `>${id}\n${sequences.join(":")}\n`;
}

/**
 * Builds CLI arguments for `esm-fold`.
 * @param fastaPath Input FASTA path.
 * @param outDir Output directory path.
 * @param options Server engine options.
 * @param jobOptions Optional per-job prediction options.
 * @returns Argument vector for `esm-fold`.
 */
export function esmFoldArgs(
	fastaPath: string,
	outDir: string,
	options: Pick<MultiEngineOptions, "accelerator">,
	jobOptions?: PredictionOptions,
): string[] {
	const args = ["-i", fastaPath, "-o", outDir];
	if (jobOptions?.recyclingSteps !== undefined) {
		args.push("--num-recycles", String(jobOptions.recyclingSteps));
	}
	if (options.accelerator === "cpu") {
		args.push("--cpu-only");
	}
	return args;
}

/**
 * Formats chains into Google DeepMind's AlphaFold3 dialect JSON schema.
 * @param name Job identifier.
 * @param chains Job chains to serialize.
 * @param seed Optional integer model seed.
 * @returns Pretty-printed JSON string.
 */
export function toAlphaFold3Json(name: string, chains: JobChain[], seed?: number): string {
	const used = new Set<string>();
	const sequences = chains.map((chain) => {
		const count = Math.max(1, chain.copies ?? 1);
		const allocated = allocateChainIds(chain, count, used);
		const ids = allocated.length === 1 ? allocated[0] : allocated;
		if (chain.type === "ligand") {
			const fmt = chain.ligandFormat ?? "smiles";
			return {
				ligand: {
					id: ids,
					...(fmt === "ccd" ? { ccdCodes: [chain.sequence] } : { smiles: chain.sequence }),
				},
			};
		}
		return {
			[chain.type]: {
				id: ids,
				sequence: chain.sequence,
				...(chain.modifications && chain.modifications.length > 0
					? {
							modifications: chain.modifications.map((m) => ({
								ptmPosition: m.position,
								ptmType: m.ccd,
							})),
						}
					: {}),
			},
		};
	});

	return JSON.stringify(
		{
			name,
			dialect: "alphafold3",
			version: 1,
			modelSeeds: [seed ?? 1],
			sequences,
		},
		null,
		2,
	);
}

/**
 * Builds CLI arguments for a local AlphaFold3 runner command.
 * @param jsonPath Input AlphaFold3 JSON file path.
 * @param outDir Output directory path.
 * @returns Argument vector for the AlphaFold3 command.
 */
export function alphafold3Args(jsonPath: string, outDir: string): string[] {
	return ["--json_path", jsonPath, "--output_dir", outDir];
}

function readNpzScalar(arrays: Record<string, { data: Float32Array | Float64Array | Int32Array }>, keys: string[]): number | undefined {
	for (const key of keys) {
		const arr = arrays[key];
		if (arr && arr.data.length > 0 && Number.isFinite(arr.data[0])) {
			return Number(arr.data[0]);
		}
	}
	return undefined;
}

/**
 * Reads Chai-1 predicted structures (`pred.model_idx_*.cif`) and accompanying `scores.model_idx_*.npz` files.
 * @param outDir Output directory passed to `chai-lab fold`.
 * @returns Ranked structure models with confidence scores.
 */
export function collectChaiOutputs(outDir: string): StructureModel[] {
	if (!existsSync(outDir)) return [];
	const found: { index: number; path: string; format: "cif" | "pdb"; parentDir: string }[] = [];
	for (const entry of readdirSync(outDir, { withFileTypes: true, recursive: true })) {
		if (!entry.isFile()) continue;
		const match = /^pred\.model_idx_(\d+)\.(cif|pdb)$/.exec(entry.name);
		if (!match) continue;
		found.push({
			index: Number.parseInt(match[1], 10),
			format: match[2] as "cif" | "pdb",
			parentDir: entry.parentPath,
			path: join(entry.parentPath, entry.name),
		});
	}
	found.sort((a, b) => a.index - b.index);

	return found.map((item, rank) => {
		const text = readFileSync(item.path, "utf8");
		const scorePath = join(item.parentDir, `scores.model_idx_${item.index}.npz`);
		const rawMetrics: Record<string, unknown> = {};
		if (existsSync(scorePath)) {
			try {
				const arrays = parseNpz(new Uint8Array(readFileSync(scorePath)));
				const agg = readNpzScalar(arrays, ["aggregate_score", "ranking_score"]);
				const ptm = readNpzScalar(arrays, ["ptm"]);
				const iptm = readNpzScalar(arrays, ["iptm"]);
				if (agg !== undefined) rawMetrics.confidence_score = agg;
				if (ptm !== undefined) rawMetrics.ptm = ptm;
				if (iptm !== undefined) rawMetrics.iptm = iptm;
			} catch {}
		}
		const residues = parseResidues(text, item.format);
		const confidence = normalizeConfidence(rawMetrics, undefined, residues.length > 0 ? residues : undefined);
		return {
			index: rank,
			text,
			format: item.format,
			...(Object.keys(confidence).length > 0 ? { confidence } : {}),
		};
	});
}

function modelSortIndex(name: string): number {
	const match = /(?:model|sample|rank)[_-]?(\d+)/i.exec(name);
	return match ? Number.parseInt(match[1], 10) : 0;
}

function findConfidenceJsonNear(parentDir: string, stem: string): Record<string, unknown> | undefined {
	try {
		const files = readdirSync(parentDir).filter((f) => f.endsWith(".json"));
		const preferred = [
			`${stem}_confidences_aggregated.json`,
			`${stem}_summary_confidences.json`,
			`${stem}_confidences.json`,
			`summary_confidence_${stem}.json`,
			`${stem.replace(/_sample_(\d+)$/, "_summary_confidence_sample_$1")}.json`,
		];
		for (const candidate of preferred) {
			if (files.includes(candidate)) {
				return JSON.parse(readFileSync(join(parentDir, candidate), "utf8")) as Record<string, unknown>;
			}
		}
		const summaries = files.filter((f) => /confidence/i.test(f) && /summary|aggregated/i.test(f));
		if (summaries.length === 1) {
			return JSON.parse(readFileSync(join(parentDir, summaries[0]), "utf8")) as Record<string, unknown>;
		}
	} catch {}
	return undefined;
}

/**
 * Recursively collects predicted `.cif` and `.pdb` structures and companion confidence JSONs
 * produced by Protenix, OpenFold3, ESMFold, or AlphaFold3.
 * @param outDir Output directory passed to the local engine.
 * @returns Ranked structure models sorted by sample/model index.
 */
export function collectEngineOutputs(outDir: string): StructureModel[] {
	if (!existsSync(outDir)) return [];
	const found: { sortIdx: number; name: string; path: string; format: "cif" | "pdb"; parentDir: string }[] = [];
	for (const entry of readdirSync(outDir, { withFileTypes: true, recursive: true })) {
		if (!entry.isFile()) continue;
		const lower = entry.name.toLowerCase();
		if (!lower.endsWith(".cif") && !lower.endsWith(".pdb")) continue;
		if (lower.startsWith("template_")) continue;
		found.push({
			sortIdx: modelSortIndex(entry.name),
			name: entry.name,
			format: lower.endsWith(".cif") ? "cif" : "pdb",
			parentDir: entry.parentPath,
			path: join(entry.parentPath, entry.name),
		});
	}
	found.sort((a, b) => a.sortIdx - b.sortIdx || a.name.localeCompare(b.name));

	return found.map((item, rank) => {
		const text = readFileSync(item.path, "utf8");
		const stem = basename(item.name, `.${item.format}`).replace(/_model$/, "");
		const rawConf = findConfidenceJsonNear(item.parentDir, stem);
		const normalizedRaw: Record<string, unknown> = { ...(rawConf ?? {}) };
		if (rawConf && typeof rawConf.sample_ranking_score === "number" && normalizedRaw.confidence_score === undefined) {
			normalizedRaw.confidence_score = rawConf.sample_ranking_score;
		}
		if (rawConf && typeof rawConf.ranking_score === "number" && normalizedRaw.confidence_score === undefined) {
			normalizedRaw.confidence_score = rawConf.ranking_score;
		}
		if (rawConf && typeof rawConf.avg_plddt === "number" && normalizedRaw.complex_plddt === undefined) {
			normalizedRaw.complex_plddt = rawConf.avg_plddt;
		}
		if (rawConf && typeof rawConf.gpde === "number" && normalizedRaw.complex_pde === undefined) {
			normalizedRaw.complex_pde = rawConf.gpde;
		}
		const residues = parseResidues(text, item.format);
		const confidence = normalizeConfidence(normalizedRaw, undefined, residues.length > 0 ? residues : undefined);
		return {
			index: rank,
			text,
			format: item.format,
			...(Object.keys(confidence).length > 0 ? { confidence } : {}),
		};
	});
}

function detectVersion(command: string): string | undefined {
	try {
		const res = spawnSync(command, ["--version"], { encoding: "utf8", timeout: 5000 });
		if (res.status !== 0) return undefined;
		const line = `${res.stdout ?? ""}\n${res.stderr ?? ""}`.trim().split(/\r?\n/)[0]?.trim();
		return line || undefined;
	} catch {
		return undefined;
	}
}

/**
 * Creates a unified `fold-server` runner that dispatches each job to Boltz-2, Boltz-1,
 * Chai-1, Protenix, OpenFold3, ESMFold, or AlphaFold3 according to `job.model`.
 * @param options Server runner configuration and per-engine CLI commands.
 * @returns A `Runner` function compatible with `JobQueue`.
 */
export function multiEngineRunner(options: MultiEngineOptions): Runner {
	const boltz = boltzRunner({
		...options,
		command: options.commands.boltz,
	});
	const versionCache = new Map<string, string | undefined>();

	return (id, chains, signal, extra) => {
		const engine: LocalEngine = extra?.model ?? "boltz2";
		if (engine === "boltz2" || engine === "boltz1") {
			return boltz(id, chains, signal, extra);
		}

		const compatibilityError = validateChainsForModel(engine, chains);
		if (compatibilityError) {
			return Promise.reject(new Error(compatibilityError));
		}

		const command = commandForEngine(engine, options.commands);
		if (engine === "protenix") {
			const version = detectVersion(command);
			if (!version || !/^(?:protenix,? (?:version )?)?v?1\.\d+\.\d+$/i.test(version)) {
				return Promise.reject(new Error("Only Protenix v1 is permitted. Cannot verify a v1 installation."));
			}
			versionCache.set(command, version);
		}
		return new Promise<BoltzRunResult>((resolve, reject) => {
			const dir = join(options.workDir, id);
			const outDir = join(dir, "out");
			rmSync(dir, { recursive: true, force: true });
			mkdirSync(outDir, { recursive: true });

			const msaPaths: Record<string, string> = {};
			for (const chain of chains) {
				if (chain.type === "protein" && chain.customMsa) {
					const msaFile = join(dir, `msa_${chain.id}.${chain.customMsa.format}`);
					writeFileSync(msaFile, chain.customMsa.content);
					msaPaths[chain.id] = msaFile;
				}
			}

			const useMsa = wantsMsaServer(extra?.options?.msaMode, options.msaServer, engine);

			let cliArgs: string[];
			if (engine === "chai1") {
				const fastaPath = join(dir, `${id}.fasta`);
				writeFileSync(fastaPath, toChaiFasta(chains));
				cliArgs = chaiArgs(fastaPath, outDir, options, extra?.options);
			} else if (engine === "protenix") {
				const jsonPath = join(dir, `${id}.json`);
				writeFileSync(jsonPath, toProtenixJson(id, chains, extra?.constraints));
				cliArgs = protenixArgs(jsonPath, outDir, options, extra?.options);
			} else if (engine === "openfold3") {
				const jsonPath = join(dir, `${id}.json`);
				writeFileSync(jsonPath, toOpenFold3Json(id, chains, useMsa, msaPaths));
				cliArgs = openfold3Args(jsonPath, outDir, options, extra?.options);
			} else if (engine === "esmfold") {
				const fastaPath = join(dir, `${id}.fasta`);
				writeFileSync(fastaPath, toEsmFoldFasta(id, chains));
				cliArgs = esmFoldArgs(fastaPath, outDir, options, extra?.options);
			} else {
				const jsonPath = join(dir, `${id}.json`);
				writeFileSync(jsonPath, toAlphaFold3Json(id, chains, extra?.options?.seed));
				cliArgs = alphafold3Args(jsonPath, outDir);
			}

			let log = "";
			const [program, args] = limitMemory(command, cliArgs, options.memoryLimit);
			const env =
				extra?.gpuDevice !== undefined
					? { ...process.env, CUDA_VISIBLE_DEVICES: extra.gpuDevice }
					: process.env;
			const child = spawn(program, args, {
				stdio: ["ignore", "pipe", "pipe"],
				detached: true,
				env,
			});

			const killDelay = options.abortKillMs ?? ABORT_KILL_MS;
			let forceKill: ReturnType<typeof setTimeout> | undefined;
			const kill = () => {
				try {
					if (child.pid) process.kill(-child.pid, "SIGTERM");
				} catch {}
				if (forceKill || !child.pid) return;
				const pid = child.pid;
				forceKill = setTimeout(() => {
					try {
						process.kill(-pid, "SIGKILL");
					} catch {}
				}, killDelay);
				forceKill.unref();
			};
			if (signal.aborted) kill();
			signal.addEventListener("abort", kill, { once: true });

			const collect = (chunk: Buffer) => {
				const text = chunk.toString();
				log = (log + text).slice(-LOG_TAIL);
				options.onOutput?.(id, text);
				if (extra?.onProgress) {
					const progress = parseBoltzProgress(text);
					if (progress) extra.onProgress(progress);
				}
			};
			child.stdout.on("data", collect);
			child.stderr.on("data", collect);

			let settled = false;
			const finish = (error?: Error, result?: BoltzRunResult) => {
				if (settled) return;
				settled = true;
				if (forceKill) clearTimeout(forceKill);
				signal.removeEventListener("abort", kill);
				rmSync(dir, { recursive: true, force: true });
				if (error) reject(error);
				else resolve(result!);
			};

			child.on("error", (error: NodeJS.ErrnoException) => {
				if (error.code === "ENOENT") {
					finish(new Error(missingEngineMessage(engine, command)));
				} else {
					finish(error);
				}
			});
			child.on("close", (code, exitSignal) => {
				if (signal.aborted) return finish(new Error("aborted"));
				if (exitSignal === "SIGKILL" || exitSignal === "SIGTERM" || code === 137) {
					const limit = options.memoryLimit ? ` (the RAM limit is ${options.memoryLimit})` : "";
					return finish(
						new Error(
							`${MODEL_LABELS[engine]} was killed, most likely for running out of memory and swap${limit}. Add more swap, try fewer or shorter chains, or change --max-memory.`,
						),
					);
				}
				try {
					const models =
						code === 0
							? engine === "chai1"
								? collectChaiOutputs(outDir)
								: collectEngineOutputs(outDir)
							: [];
					if (models.length === 0) {
						return finish(new Error(`${MODEL_LABELS[engine]} exited with code ${code}. ${outputTail(log)}`.trim()));
					}
					if (!versionCache.has(command)) {
						versionCache.set(command, detectVersion(command));
					}
					const version = versionCache.get(command);
					const top = models[0];
					finish(undefined, {
						text: top.text,
						format: top.format,
						models,
						...(top.confidence ? { confidence: top.confidence } : {}),
						...(version ? { engineVersion: version } : {}),
						...(engine === "esmfold" && basename(command) === ESMFOLD_HF_BIN
							? { modelRevision: `${ESMFOLD_HF_MODEL}@${ESMFOLD_HF_REVISION}` }
							: {}),
					});
				} catch (error) {
					finish(error instanceof Error ? error : new Error(String(error)));
				}
			});
		});
	};
}
