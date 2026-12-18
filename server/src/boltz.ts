import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exportBoltzYaml } from "../../utils/bio-formats";
import { downsampleMatrix, normalizeConfidence, parseResidues } from "../../utils/confidence";
import { JobChain, wantsMsaServer } from "../../utils/fold-server-api";
import { LocalEngine } from "../../utils/models";
import {
	ConfidenceMetrics,
	Constraint,
	JobProgress,
	PredictionOptions,
	StructureModel,
	TemplateInput,
} from "../../utils/types";
import { boltzWeightsPins, ensureBoltzWeights } from "./boltz-weights";
import { npyToMatrix, parseNpz } from "./npz";

/** Full input passed to a runner for one job. */
export type RunnerJobInput = {
	chains: JobChain[];
	model?: LocalEngine;
	options?: PredictionOptions;
	constraints?: Constraint[];
	templates?: TemplateInput[];
	gpuDevice?: string;
	onProgress?: (progress: JobProgress) => void;
};

/** Full output returned by a runner: coordinate models, confidence metrics, PAE, optional YAML, and engine version. */
export type BoltzRunResult = {
	/** Top-ranked coordinate text. */
	text: string;
	/** File format of the top-ranked model (defaults to `cif`). */
	format?: "cif" | "pdb";
	/** All ranked models produced by the engine (`model_0`..`model_N`). */
	models: StructureModel[];
	/** Confidence metrics for the top-ranked model. */
	confidence?: ConfidenceMetrics;
	/** Exact Boltz YAML input when applicable. */
	yaml?: string;
	/** Engine CLI version string when detectable. */
	engineVersion?: string;
	/** Pinned model weights as `repository@revision`, when known. */
	modelRevision?: string;
	/** SHA-256 digests of the verified checkpoint files, by file name. */
	weightsSha256?: Record<string, string>;
};

/** How to run the `boltz` command. */
export type BoltzOptions = {
	prepareWeights?: typeof ensureBoltzWeights;
	/** Path or name of the `boltz` executable. */
	command: string;
	/** Hardware Boltz runs on. */
	accelerator: "gpu" | "cpu";
	/** Whether to build MSAs with an MSA server by default. */
	msaServer: boolean;
	/** Admin-configured endpoint, required when server MSA is enabled. */
	msaServerUrl?: string;
	/** MSA pairing strategy for multimers (`greedy` or `complete`). */
	msaPairingStrategy?: "greedy" | "complete";
	/** Folder that holds each job's temporary input and output. */
	workDir: string;
	/**
	 * Most RAM one job may use, as a systemd size such as `75%` or `6G`.
	 * When set, Boltz runs in its own systemd scope: memory over the limit is
	 * moved to swap, and only when swap is full or missing is that job killed,
	 * never fold-server itself.
	 */
	memoryLimit?: string;
	/** Milliseconds to wait after SIGTERM before sending SIGKILL on abort. */
	abortKillMs?: number;
	/**
	 * Receives the engine's console output as it arrives, tagged with the job ID. Only
	 * `fold-server engines warmup` sets it, since it folds a fixed public test protein;
	 * the job server never does, so user jobs' output stays out of logs.
	 */
	onOutput?: (id: string, chunk: string) => void;
};

/**
 * Folds a job and returns either the top mmCIF string (for simple test stubs)
 * or a full `BoltzRunResult`. Rejects when aborted or when Boltz fails.
 */
export type Runner = (
	id: string,
	chains: JobChain[],
	signal: AbortSignal,
	extra?: Omit<RunnerJobInput, "chains">,
) => Promise<string | BoltzRunResult>;

/**
 * Number of trailing engine output characters kept for a failed job's own error message.
 * The tail is stored only in that job's record and never written to the server log.
 */
export const LOG_TAIL = 2000;

/**
 * Returns the last lines of an engine's captured output for a failed job's error message.
 * @param log Captured output, already cut to at most `LOG_TAIL` characters.
 * @returns Up to the last five non-empty lines, joined with newlines.
 */
export function outputTail(log: string): string {
	return log.trim().split(/\r\n|\n|\r/).filter((line) => line.trim() !== "").slice(-5).join("\n");
}

/** Milliseconds to wait after SIGTERM before escalating to SIGKILL when aborting a job. */
const ABORT_KILL_MS = 5_000;

/**
 * Writes chains (and optional constraints, custom MSA paths, templates) as a Boltz-2 input YAML file.
 * Without the MSA server, protein chains without a custom MSA use `msa: empty` (single-sequence mode).
 */
export function toBoltzYaml(
	chains: JobChain[],
	msaServer: boolean,
	extra: {
		constraints?: Constraint[];
		msaPaths?: Record<string, string>;
		templatePaths?: { path: string; chainId?: string }[];
	} = {},
): string {
	return exportBoltzYaml({
		chains,
		msaServer,
		constraints: extra.constraints,
		msaPaths: extra.msaPaths,
		templatePaths: extra.templatePaths,
	});
}

/**
 * Finds the top-ranked structure Boltz wrote somewhere under a folder.
 * @param dir The `--out_dir` given to Boltz.
 * @returns The path to the `_model_0.cif` file, or undefined when there is none or the folder is missing.
 */
export function findModel(dir: string): string | undefined {
	return findModels(dir).find((m) => m.index === 0)?.path;
}

/**
 * Finds all ranked model files (`_model_<idx>.cif` or `.pdb`) Boltz wrote under `dir`, sorted by rank.
 */
function findModels(dir: string): { index: number; path: string; format: "cif" | "pdb"; parentDir: string; stem: string }[] {
	if (!existsSync(dir)) return [];
	const found: { index: number; path: string; format: "cif" | "pdb"; parentDir: string; stem: string }[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
		if (!entry.isFile()) continue;
		const match = /^(.+)_model_(\d+)\.(cif|pdb)$/.exec(entry.name);
		if (!match) continue;
		found.push({
			stem: match[1],
			index: Number.parseInt(match[2], 10),
			format: match[3] as "cif" | "pdb",
			parentDir: entry.parentPath,
			path: join(entry.parentPath, entry.name),
		});
	}
	return found.sort((a, b) => a.index - b.index);
}

/**
 * Reads all ranked models and accompanying Boltz confidence/affinity/PAE files from `--out_dir`.
 */
export function collectBoltzOutputs(outDir: string): StructureModel[] {
	const modelFiles = findModels(outDir);
	if (modelFiles.length === 0) return [];

	let affinityRaw: Record<string, unknown> | undefined;
	const predDir = modelFiles[0].parentDir;
	try {
		for (const file of readdirSync(predDir)) {
			if (file.startsWith("affinity_") && file.endsWith(".json")) {
				affinityRaw = JSON.parse(readFileSync(join(predDir, file), "utf8")) as Record<string, unknown>;
				break;
			}
		}
	} catch {}

	const models: StructureModel[] = [];
	for (const item of modelFiles) {
		const text = readFileSync(item.path, "utf8");
		let confRaw: Record<string, unknown> | undefined;
		const confPath = join(item.parentDir, `confidence_${item.stem}_model_${item.index}.json`);
		if (existsSync(confPath)) {
			try {
				confRaw = JSON.parse(readFileSync(confPath, "utf8")) as Record<string, unknown>;
			} catch {}
		}

		const paePath = join(item.parentDir, `pae_${item.stem}_model_${item.index}.npz`);
		let pae: number[][] | undefined;
		let paeSize: number | undefined;
		if (existsSync(paePath)) {
			try {
				const arrays = parseNpz(new Uint8Array(readFileSync(paePath)));
				const arr = arrays.pae ?? Object.values(arrays)[0];
				const matrix = arr ? npyToMatrix(arr) : undefined;
				if (matrix && matrix.length > 0) {
					paeSize = matrix.length;
					pae = downsampleMatrix(matrix);
				}
			} catch {}
		}

		const residues = parseResidues(text, item.format);
		const confidence = normalizeConfidence(
			{ ...(confRaw ?? {}), ...(pae ? { pae, paeSize } : {}) },
			affinityRaw,
			residues.length > 0 ? residues : undefined,
		);

		models.push({
			index: item.index,
			text,
			format: item.format,
			...(Object.keys(confidence).length > 0 ? { confidence } : {}),
		});
	}
	return models;
}

/**
 * Parses a chunk of Boltz stdout/stderr into a structured `JobProgress` update, or `null` when unchanged.
 */
export function parseBoltzProgress(chunk: string): JobProgress | null {
	const lines = chunk.split(/[\r\n]+/).map((l) => l.trim()).filter(Boolean);
	let latest: JobProgress | null = null;
	for (const line of lines) {
		const lower = line.toLowerCase();
		const pctMatch = /(\d{1,3})%/.exec(line);
		const percent = pctMatch ? Math.min(100, Number.parseInt(pctMatch[1], 10)) : undefined;
		if (lower.includes("msa") || lower.includes("colabfold") || lower.includes("mmseqs")) {
			latest = { stage: "msa", ...(percent !== undefined ? { percent } : {}) };
		} else if (lower.includes("predict") || lower.includes("diffusion") || lower.includes("recycl")) {
			latest = { stage: "predicting", ...(percent !== undefined ? { percent } : {}) };
		} else if (lower.includes("writing") || lower.includes("saving")) {
			latest = { stage: "writing", ...(percent !== undefined ? { percent } : {}) };
		} else if (lower.includes("checking input") || lower.includes("processing")) {
			latest = { stage: "processing", ...(percent !== undefined ? { percent } : {}) };
		}
	}
	return latest;
}

/**
 * Reads the interpreter a script names on its first line, such as the venv
 * Python in a pip-installed `boltz`.
 */
export function shebangInterpreter(path: string): string | undefined {
	try {
		const first = readFileSync(path, "utf8").slice(0, 300).split("\n")[0];
		if (!first.startsWith("#!")) return undefined;
		return first.slice(2).trim().split(/\s+/)[0] || undefined;
	} catch {
		return undefined;
	}
}

/**
 * Explains why the `boltz` command could not be started.
 */
export function missingBoltzMessage(command: string): string {
	if (command.includes("/") && existsSync(command)) {
		const interpreter = shebangInterpreter(command);
		if (interpreter && !existsSync(interpreter)) {
			return `"${command}" exists, but the Python it starts (${interpreter}) does not. This happens when a venv is moved or renamed; recreate the venv where it now lives.`;
		}
	}
	return `Could not find "${command}". Install Boltz with "pip install boltz==2.2.1 torch==2.6.0" or pass --boltz.`;
}

/**
 * Checks a `--max-memory` value.
 */
export function parseMemoryLimit(value: string): string | undefined {
	const trimmed = value.trim();
	if (trimmed.toLowerCase() === "off") return undefined;
	const percent = /^(\d+)%$/.exec(trimmed);
	if (percent && Number(percent[1]) >= 1 && Number(percent[1]) <= 100) return trimmed;
	if (/^\d+(\.\d+)?[KMGT]$/i.test(trimmed) && Number.parseFloat(trimmed) > 0) return trimmed.toUpperCase();
	throw new Error(`--max-memory must be a percentage of RAM (like 75%), a size (like 6G or 8192M) or "off", not "${value}"`);
}

/**
 * Wraps a command so it runs in a new systemd user scope with a RAM limit.
 */
export function limitMemory(command: string, args: string[], limit: string | undefined): [string, string[]] {
	if (!limit) return [command, args];
	return ["systemd-run", ["--user", "--scope", "--quiet", "--collect", "-p", `MemoryMax=${limit}`, "--", command, ...args]];
}

/**
 * Checks that `systemd-run --user --scope` works here.
 */
export function canLimitMemory(run: (command: string, args: string[]) => number | null = (command, args) => spawnSync(command, args, { stdio: "ignore", timeout: 10000 }).status): boolean {
	if (process.platform !== "linux") return false;
	try {
		return run("systemd-run", ["--user", "--scope", "--quiet", "--collect", "-p", "MemoryMax=64M", "--", "true"]) === 0;
	} catch {
		return false;
	}
}

/**
 * Probes `<command> --version` once to record provenance, returning undefined if unavailable.
 * @param command Executable path or name.
 * @returns First line of version output, or undefined.
 */
export function detectCommandVersion(command: string): string | undefined {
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
 * Writes any user-supplied protein MSA files into a job's work directory.
 * @param dir Job work directory.
 * @param chains Job chains.
 * @returns Map of chain ID to written MSA file path.
 */
export function writeCustomMsas(dir: string, chains: readonly JobChain[]): Record<string, string> {
	const msaPaths: Record<string, string> = {};
	for (const chain of chains) {
		if (chain.type === "protein" && chain.customMsa) {
			const msaFile = join(dir, `msa_${chain.id}.${chain.customMsa.format}`);
			writeFileSync(msaFile, chain.customMsa.content);
			msaPaths[chain.id] = msaFile;
		}
	}
	return msaPaths;
}

/** Options for `runEngineProcess`. */
export type EngineProcessOptions = {
	/** Job identifier for output callbacks. */
	id: string;
	/** Display label for error messages (e.g. "Boltz", "Chai-1"). */
	label: string;
	/** Engine executable. */
	command: string;
	/** Engine CLI arguments. */
	cliArgs: string[];
	/** Temporary job directory cleaned up when the process finishes. */
	dir: string;
	/** Abort signal cancelling the job. */
	signal: AbortSignal;
	/** Optional RAM limit passed to `limitMemory`. */
	memoryLimit?: string;
	/** Optional GPU device ID for `CUDA_VISIBLE_DEVICES`. */
	gpuDevice?: string;
	/** Grace period before SIGKILL after SIGTERM. */
	abortKillMs?: number;
	/** Callback for raw stdout/stderr chunks. */
	onOutput?: (id: string, text: string) => void;
	/** Callback for parsed progress updates. */
	onProgress?: (progress: JobProgress) => void;
	/** Error message when the command is not found (ENOENT). */
	missingMessage: () => string;
	/** Builds the final `BoltzRunResult` once the process exits with code 0. */
	collectResult: (code: number | null, log: string) => BoltzRunResult;
};

/**
 * Spawns a folding engine subprocess with memory limiting, abort escalation, log tailing,
 * OOM detection, and automatic work-directory cleanup.
 */
export function runEngineProcess(opts: EngineProcessOptions): Promise<BoltzRunResult> {
	return new Promise<BoltzRunResult>((resolve, reject) => {
		let log = "";
		const [program, args] = limitMemory(opts.command, opts.cliArgs, opts.memoryLimit);
		const env =
			opts.gpuDevice !== undefined
				? { ...process.env, CUDA_VISIBLE_DEVICES: opts.gpuDevice }
				: process.env;
		const child = spawn(program, args, {
			stdio: ["ignore", "pipe", "pipe"],
			detached: true,
			env,
		});
		const killDelay = opts.abortKillMs ?? ABORT_KILL_MS;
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
		if (opts.signal.aborted) kill();
		opts.signal.addEventListener("abort", kill, { once: true });

		const collect = (chunk: Buffer) => {
			const text = chunk.toString();
			log = (log + text).slice(-LOG_TAIL);
			opts.onOutput?.(opts.id, text);
			if (opts.onProgress) {
				const progress = parseBoltzProgress(text);
				if (progress) opts.onProgress(progress);
			}
		};
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);

		let settled = false;
		const finish = (error?: Error, result?: BoltzRunResult) => {
			if (settled) return;
			settled = true;
			if (forceKill) clearTimeout(forceKill);
			opts.signal.removeEventListener("abort", kill);
			rmSync(opts.dir, { recursive: true, force: true });
			if (error) reject(error);
			else resolve(result!);
		};

		child.on("error", (error: NodeJS.ErrnoException) => {
			finish(error.code === "ENOENT" ? new Error(opts.missingMessage()) : error);
		});
		child.on("close", (code, exitSignal) => {
			if (opts.signal.aborted) return finish(new Error("aborted"));
			if (exitSignal === "SIGKILL" || exitSignal === "SIGTERM" || code === 137) {
				const limit = opts.memoryLimit ? ` (the RAM limit is ${opts.memoryLimit})` : "";
				return finish(
					new Error(
						`${opts.label} was killed, most likely for running out of memory and swap${limit}. Add more swap, try fewer or shorter chains, or change --max-memory.`,
					),
				);
			}
			try {
				finish(undefined, opts.collectResult(code, log));
			} catch (error) {
				finish(error instanceof Error ? error : new Error(String(error)));
			}
		});
	});
}

/**
 * Builds the arguments for `boltz predict`, honoring both server defaults and per-job options.
 */
export function boltzArgs(
	input: string,
	outDir: string,
	options: BoltzOptions,
	jobOptions?: PredictionOptions,
	model?: "boltz1" | "boltz2",
): string[] {
	const useMsaServer = wantsMsaServer(jobOptions?.msaMode, options.msaServer);
	const recycling = jobOptions?.recyclingSteps ?? 3;
	const samples = jobOptions?.diffusionSamples ?? 1;

	const args = [
		"predict",
		input,
		"--out_dir",
		outDir,
		"--output_format",
		"mmcif",
		"--recycling_steps",
		String(recycling),
		"--diffusion_samples",
		String(samples),
		"--accelerator",
		options.accelerator,
		"--override",
	];
	if (model === "boltz1") {
		args.push("--model", "boltz1");
	}
	if (jobOptions?.samplingSteps !== undefined) {
		args.push("--sampling_steps", String(jobOptions.samplingSteps));
	}
	if (jobOptions?.stepScale !== undefined) {
		args.push("--step_scale", String(jobOptions.stepScale));
	}
	if (jobOptions?.seed !== undefined) {
		args.push("--seed", String(jobOptions.seed));
	}
	if (jobOptions?.usePotentials) {
		args.push("--use_potentials");
	}
	if (useMsaServer) {
		if (!options.msaServerUrl) throw new Error("Server MSA requires an admin-configured URL.");
		args.push("--use_msa_server", "--msa_server_url", options.msaServerUrl);
		if (options.msaPairingStrategy) {
			args.push("--msa_pairing_strategy", options.msaPairingStrategy);
		}
	}
	return args;
}

/**
 * Makes a runner that folds each job with the local `boltz predict` command,
 * returning all ranked models, confidence scores, PAE matrices, and exact input YAML.
 */
export function boltzRunner(options: BoltzOptions): Runner {
	let cachedVersion: string | undefined | null = null;
	return async (id, chains, signal, extra) => {
		const boltzModel = extra?.model === "boltz1" ? "boltz1" : "boltz2";
		const cache = await (options.prepareWeights ?? ensureBoltzWeights)(boltzModel, signal);
		signal.throwIfAborted();
		const dir = join(options.workDir, id);
		let yaml: string;
		let cliArgs: string[];
		try {
			rmSync(dir, { recursive: true, force: true });
			mkdirSync(dir, { recursive: true });

			const msaPaths = writeCustomMsas(dir, chains);
			const templatePaths: { path: string; chainId?: string }[] = [];
			(extra?.templates ?? []).forEach((tpl, idx) => {
				const tplFile = join(dir, `template_${idx}.${tpl.format}`);
				writeFileSync(tplFile, tpl.text);
				templatePaths.push({ path: tplFile, ...(tpl.chainId ? { chainId: tpl.chainId } : {}) });
			});

			const useMsaServer = wantsMsaServer(extra?.options?.msaMode, options.msaServer);
			const effectiveChains =
				boltzModel === "boltz1"
					? chains.map((c) => (c.predictAffinity ? { ...c, predictAffinity: undefined } : c))
					: chains;

			yaml = toBoltzYaml(effectiveChains, useMsaServer, {
				constraints: extra?.constraints,
				msaPaths,
				templatePaths,
			});
			const input = join(dir, `${id}.yaml`);
			writeFileSync(input, yaml);
			cliArgs = [...boltzArgs(input, join(dir, "out"), options, extra?.options, boltzModel), "--cache", cache];
		} catch (error) {
			rmSync(dir, { recursive: true, force: true });
			throw error;
		}

		return runEngineProcess({
			id,
			label: "Boltz",
			command: options.command,
			cliArgs,
			dir,
			signal,
			memoryLimit: options.memoryLimit,
			gpuDevice: extra?.gpuDevice,
			abortKillMs: options.abortKillMs,
			onOutput: options.onOutput,
			onProgress: extra?.onProgress,
			missingMessage: () => missingBoltzMessage(options.command),
			collectResult: (code, log) => {
				const models = code === 0 ? collectBoltzOutputs(join(dir, "out")) : [];
				if (models.length === 0) {
					throw new Error(`Boltz exited with code ${code}. ${outputTail(log)}`.trim());
				}
				if (cachedVersion === null) {
					cachedVersion = detectCommandVersion(options.command);
				}
				const top = models[0];
				return {
					text: top.text,
					format: top.format,
					models,
					...(top.confidence ? { confidence: top.confidence } : {}),
					yaml,
					...(cachedVersion ? { engineVersion: cachedVersion } : {}),
					...boltzWeightsPins(boltzModel),
				};
			},
		});
	};
}
