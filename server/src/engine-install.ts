import { spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { totalmem } from "node:os";
import { join } from "node:path";
import { canRun } from "./config";
import { LocalEngine } from "../../utils/models";
import { DEFAULT_ENGINE_COMMANDS, EngineCommands } from "./engines";
import { ESMFOLD_HF_BIN, esmfoldWrapperScript } from "./esmfold-wrapper";
import { ensureUv, uvManagedPython } from "./uv";

/** Keys in `EngineCommands` that `fold-server` can install into its own virtual environments. AlphaFold3 needs weights only Google DeepMind hands out, so it is set up by hand. */
export type ManagedEngineKey = Exclude<keyof EngineCommands, "alphafold3">;

/** Installation specification for one PyPI-managed local folding engine. */
export type ManagedEngineSpec = {
	/** Engine key matching `EngineCommands`. */
	key: ManagedEngineKey;
	/** Human-readable name for logs. */
	label: string;
	/** Executable installed inside the engine's venv `bin/` directory. */
	bin: string;
	/** PyPI package specifications passed to `pip install`. */
	packages: readonly string[];
	/** Python versions (`major.minor`) the engine's published requirements support, best first. */
	pythons: readonly string[];
	/** Builds a script written to the venv's `bin/<bin>` after `pip install`, given the venv's Python path, for engines whose package has no command of its own. */
	script?: (python: string) => string;
	/** Commands from earlier installs of the same engine, on `PATH` or in the venv's `bin/`, that count as already installed. */
	legacyBins?: readonly string[];
	/** Smallest total RAM, in bytes, for the engine to be offered at the install prompt. */
	minMemoryBytes?: number;
	/** Extra note shown next to the engine at the install prompt. */
	note?: string;
};

/** Result of running a subprocess during engine installation. */
export type SubprocessResult = {
	/** Process exit code, or null when terminated by a signal. */
	code: number | null;
	/** Combined trailing output on failure. */
	output: string;
};

/** Runner function signature for subprocess execution (injectable for unit tests); `env` is added to the inherited environment. */
export type CommandRunner = (command: string, args: string[], env?: Record<string, string>) => Promise<SubprocessResult>;

/** Options for `installManagedEngines`. */
export type InstallEnginesOptions = {
	/** Engines to install (e.g. `["boltz", "chai1"]`). Nothing is installed when this is empty or missing. */
	only?: string[];
	/** Re-run `pip install --upgrade` even when the engine is already present. */
	upgrade?: boolean;
	/** Python executable used to create virtual environments. Without it, the newest supported `python3.X` on `PATH` is used, then `python3`. */
	python?: string;
	/** Logger receiving human-readable progress lines. */
	log?: (message: string) => void;
	/** Custom subprocess runner for tests. */
	run?: CommandRunner;
	/** Custom executable availability probe for tests. */
	probe?: (command: string) => boolean;
	/** Fetches a Python of the given `major.minor` version when none on the system fits (default: uv, downloaded into the data directory). */
	managedPython?: ManagedPython;
};

/** Gets a Python of a given `major.minor` version from outside the system, returning its path or why it could not. */
export type ManagedPython = (version: string) => Promise<{ python: string } | { error: string }>;

/** Outcome summary returned by `installManagedEngines`. */
export type InstallEnginesReport = {
	/** Engine keys installed in this run. */
	installed: ManagedEngineKey[];
	/** Engine keys skipped because they were already available. */
	skipped: ManagedEngineKey[];
	/** Engine keys whose installation failed, with error summaries. */
	failed: { key: ManagedEngineKey; error: string }[];
};

/** Total RAM below which ESMFold is not offered: 15 GiB, since machines sold as 16 GB report a little less. */
export const ESMFOLD_MIN_MEMORY_BYTES = 15 * 1024 ** 3;

/** Open-source PyPI engines `fold-server` can install on request, each into its own venv with its own PyTorch (several GB each). */
export const MANAGED_ENGINE_SPECS: readonly ManagedEngineSpec[] = [
	{ key: "boltz", label: "Boltz (Boltz-2 & Boltz-1)", bin: "boltz", packages: ["boltz==2.2.1", "torch==2.6.0"], pythons: ["3.12", "3.11", "3.10"] },
	{ key: "chai1", label: "Chai-1", bin: "chai-lab", packages: ["chai_lab==0.6.1", "torch==2.6.0"], pythons: ["3.12", "3.11", "3.10"] },
	{ key: "protenix", label: "Protenix v1", bin: "protenix", packages: ["protenix==1.1.0", "torch==2.7.1"], pythons: ["3.11"] },
	{ key: "openfold3", label: "OpenFold3", bin: "run_openfold", packages: ["openfold3==0.5.1", "torch==2.9.1"], pythons: ["3.12", "3.13"] },
	{
		key: "esmfold",
		label: "ESMFold",
		bin: ESMFOLD_HF_BIN,
		packages: ["transformers==4.57.6", "torch==2.9.1"],
		pythons: ["3.12", "3.13", "3.11"],
		script: esmfoldWrapperScript,
		legacyBins: ["esm-fold"],
		minMemoryBytes: ESMFOLD_MIN_MEMORY_BYTES,
		note: "downloads about 8 GB of weights and needs 16 GB of RAM",
	},
];

const SPEC_BY_KEY = new Map<string, ManagedEngineSpec>(MANAGED_ENGINE_SPECS.map((s) => [s.key, s]));

const SPEC_ALIASES: Record<string, ManagedEngineKey> = {
	boltz1: "boltz",
	boltz2: "boltz",
	chai: "chai1",
	chailab: "chai1",
	openfold: "openfold3",
	esm: "esmfold",
};

/**
 * Looks up a managed engine by key, alias or model name.
 * @param name A name such as `boltz2`, `Chai-1`, `chai_lab` or `protenix`; case, hyphens, underscores and spaces are ignored.
 * @returns The engine's spec, or undefined when it is not managed.
 */
export function findManagedEngine(name: string): ManagedEngineSpec | undefined {
	const normalized = name.toLowerCase().replace(/[-_\s]/g, "");
	return SPEC_BY_KEY.get(SPEC_ALIASES[normalized] ?? normalized);
}

/**
 * Tells whether a managed engine is already installed, on `PATH` or in its venv, under its
 * current command or one from an earlier install.
 * @param dataDir `fold-server` data directory.
 * @param spec Engine to look for.
 * @param probe Optional availability probe for tests.
 * @returns True when one of its commands runs.
 */
export function managedEnginePresent(dataDir: string, spec: ManagedEngineSpec, probe: (command: string) => boolean = canRun): boolean {
	const binDir = join(managedEngineVenvDir(dataDir, spec.key), "bin");
	return [spec.bin, ...(spec.legacyBins ?? [])].some((name) => probe(name) || probe(join(binDir, name)));
}

/**
 * Tells whether the machine has enough RAM for an engine.
 * @param spec Engine to check.
 * @param totalMemory Total RAM in bytes (default: this machine's).
 * @returns True when the engine has no RAM minimum or the machine meets it.
 */
export function hasMemoryFor(spec: ManagedEngineSpec, totalMemory: number = totalmem()): boolean {
	return spec.minMemoryBytes === undefined || totalMemory >= spec.minMemoryBytes;
}

/**
 * Lists the managed engines to offer: those that are not installed, leaving out engines this
 * machine has too little RAM for.
 * @param dataDir `fold-server` data directory.
 * @param probe Optional availability probe for tests.
 * @param totalMemory Total RAM in bytes (default: this machine's).
 * @returns Specs of the engines that are missing.
 */
export function missingManagedEngines(
	dataDir: string,
	probe: (command: string) => boolean = canRun,
	totalMemory: number = totalmem(),
): ManagedEngineSpec[] {
	return MANAGED_ENGINE_SPECS.filter((spec) => hasMemoryFor(spec, totalMemory) && !managedEnginePresent(dataDir, spec, probe));
}

/**
 * Turns what the user typed at the engine prompt into the engines to install.
 * @param answer Text such as `all`, `1,3`, `chai1 protenix`, or an empty line.
 * @param choices The engines that were offered, in the order they were numbered.
 * @returns The chosen specs, and any words that matched nothing.
 */
export function parseEngineSelection(
	answer: string,
	choices: readonly ManagedEngineSpec[],
): { chosen: ManagedEngineSpec[]; unknown: string[] } {
	const words = answer
		.toLowerCase()
		.split(/[\s,]+/)
		.filter(Boolean);
	if (words.length === 0 || words.includes("none") || words.includes("n") || words.includes("no")) {
		return { chosen: [], unknown: [] };
	}
	if (words.includes("all") || words.includes("a")) return { chosen: [...choices], unknown: [] };
	const chosen: ManagedEngineSpec[] = [];
	const unknown: string[] = [];
	for (const word of words) {
		const spec = /^\d+$/.test(word) ? choices[Number(word) - 1] : findManagedEngine(word);
		if (!spec || !choices.includes(spec)) unknown.push(word);
		else if (!chosen.includes(spec)) chosen.push(spec);
	}
	return { chosen, unknown };
}

/**
 * Asks the user, on the terminal, which of the offered engines to install. Nothing is installed
 * without an answer, and an empty answer installs nothing.
 * @param choices Engines that are not installed yet.
 * @param ask Reads one line of input after showing a prompt.
 * @param log Prints a line of text.
 * @returns The engines the user picked.
 */
export async function promptForEngines(
	choices: readonly ManagedEngineSpec[],
	ask: (question: string) => Promise<string>,
	log: (message: string) => void,
): Promise<ManagedEngineSpec[]> {
	if (choices.length === 0) return [];
	log("These folding engines are not installed. Each goes into its own Python venv with its own PyTorch,");
	log("so expect several GB of downloads and a few minutes per engine:");
	choices.forEach((spec, index) => log(`  ${index + 1}. ${spec.label}${spec.note ? ` (${spec.note})` : ""}`));
	for (;;) {
		const answer = await ask("Install which? (numbers or names, 'all', or Enter for none): ");
		const { chosen, unknown } = parseEngineSelection(answer, choices);
		if (unknown.length === 0) return chosen;
		log(`Not an engine in the list: ${unknown.join(", ")}`);
	}
}

/** Site page with the full AlphaFold3 setup steps. */
export const ALPHAFOLD3_DOCS_URL = "https://protein-fold-predictor.malcolmjh.com/docs";

/**
 * Explains how to add AlphaFold3 by hand, which fold-server cannot do because its weights come only
 * from Google DeepMind.
 * @param platform `process.platform` of this machine.
 * @param found Whether AlphaFold3 is already set up.
 * @returns Lines to print, or none when AlphaFold3 is already set up.
 */
export function alphafold3Guide(platform: string, found: boolean): string[] {
	if (found) return [];
	if (platform !== "linux") return ["AlphaFold3 needs Linux with an NVIDIA GPU, so it cannot run on this machine."];
	return [
		"AlphaFold3 is for eligible non-commercial use only. It requires a verified non-commercial organization.",
		"AlphaFold3 is not set up. fold-server cannot install it, because only Google DeepMind hands out its weights. To add it:",
		"  1. Request the model weights from Google DeepMind (see github.com/google-deepmind/alphafold3).",
		"  2. Install AlphaFold3 and download its genetic databases (several hundred GB) as its README describes.",
		"  3. Write a script that runs 'python run_alphafold.py --model_dir <weights> --db_dir <databases> \"$@\"'.",
		"  4. Start fold-server with --alphafold3 <that script>.",
		`Details: ${ALPHAFOLD3_DOCS_URL}`,
	];
}

/**
 * Reads one line from the terminal.
 * @param question Prompt to show.
 * @returns What the user typed.
 */
export async function askOnTerminal(question: string): Promise<string> {
	const { createInterface } = await import("node:readline/promises");
	const rl = createInterface({ input: process.stdin, output: process.stdout });
	const closed = new Promise<string>((resolve) => rl.once("close", () => resolve("")));
	try {
		return await Promise.race([rl.question(question), closed]);
	} finally {
		rl.close();
	}
}

/**
 * Returns the isolated venv directory for one managed engine inside `dataDir`.
 * @param dataDir `fold-server` data directory.
 * @param key Managed engine key.
 * @returns Absolute path to the engine's venv folder.
 */
export function managedEngineVenvDir(dataDir: string, key: ManagedEngineKey): string {
	return join(dataDir, "engines", key);
}

/**
 * Returns the executable path for a managed engine inside its isolated venv.
 * @param dataDir `fold-server` data directory.
 * @param spec Engine installation spec.
 * @returns Absolute path to the engine's CLI binary.
 */
export function managedEngineBin(dataDir: string, spec: ManagedEngineSpec): string {
	return join(managedEngineVenvDir(dataDir, spec.key), "bin", spec.bin);
}

/**
 * Maps each model to the package pin fold-server installs for it, for models whose resolved
 * command is the managed venv's own executable. Commands from `PATH` or flags are left out,
 * since fold-server cannot know which package version they run.
 * @param dataDir `fold-server` data directory.
 * @param commands Resolved engine commands, as `resolveEngineCommands` returns them.
 * @returns The first package pin of each managed engine in use, such as `{ boltz2: "boltz==2.2.1" }`.
 */
export function managedEnginePackages(dataDir: string, commands: EngineCommands): Partial<Record<LocalEngine, string>> {
	const models: Record<ManagedEngineKey, LocalEngine[]> = {
		boltz: ["boltz2", "boltz1"],
		chai1: ["chai1"],
		protenix: ["protenix"],
		openfold3: ["openfold3"],
		esmfold: ["esmfold"],
	};
	const pins: Partial<Record<LocalEngine, string>> = {};
	for (const spec of MANAGED_ENGINE_SPECS) {
		if (commands[spec.key] !== managedEngineBin(dataDir, spec)) continue;
		for (const model of models[spec.key]) pins[model] = spec.packages[0];
	}
	return pins;
}

/**
 * Resolves the effective CLI command for every local engine, preferring explicit CLI flags,
 * then executables on `PATH`, then managed venvs under `<dataDir>/engines/`. A flag that does not
 * point at a runnable command falls back to the others, and is kept only when nothing else runs.
 * @param dataDir `fold-server` data directory.
 * @param overrides Explicit CLI flag overrides provided by the user.
 * @param probe Optional availability probe for tests.
 * @returns Resolved `EngineCommands` map.
 */
export function resolveEngineCommands(
	dataDir: string,
	overrides: Partial<EngineCommands> = {},
	probe: (command: string) => boolean = canRun,
): EngineCommands {
	const resolve = <K extends keyof EngineCommands>(key: K): string => {
		const explicit = overrides[key];
		if (explicit && probe(explicit)) return explicit;
		const fallback = DEFAULT_ENGINE_COMMANDS[key];
		if (probe(fallback)) return fallback;
		const spec = SPEC_BY_KEY.get(key);
		if (spec) {
			const managed = managedEngineBin(dataDir, spec);
			if (probe(managed)) return managed;
			for (const name of spec.legacyBins ?? []) {
				const legacy = join(managedEngineVenvDir(dataDir, spec.key), "bin", name);
				if (probe(legacy)) return legacy;
			}
		}
		return explicit || fallback;
	};
	return {
		boltz: resolve("boltz"),
		chai1: resolve("chai1"),
		protenix: resolve("protenix"),
		openfold3: resolve("openfold3"),
		esmfold: resolve("esmfold"),
		alphafold3: resolve("alphafold3"),
	};
}

function defaultRun(command: string, args: string[], env?: Record<string, string>): Promise<SubprocessResult> {
	return new Promise((resolve) => {
		let output = "";
		const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"], env: env ? { ...process.env, ...env } : process.env });
		const collect = (chunk: Buffer) => {
			output = (output + chunk.toString()).slice(-8000);
		};
		child.stdout.on("data", collect);
		child.stderr.on("data", collect);
		child.on("error", (error) => {
			resolve({ code: -1, output: error.message });
		});
		child.on("close", (code) => {
			resolve({ code, output });
		});
	});
}

const NO_SPACE = /no space left|disk quota|errno 28|errno 122|\bENOSPC\b|\bEDQUOT\b/i;

const NOISE = /see above for output|this is an issue with the package|^hint:|^note:|subprocess-exited-with-error|metadata-generation-failed|encountered error while generating|^[\s\u2500-\u257f\u2578\u257a]*$/i;

/**
 * Picks the most useful lines from pip's output to explain a failure. A failed build ends with
 * generic "see above for output" lines, so lines that name an actual error are preferred.
 * @param output The trailing output of the failed command.
 * @param fallback Text to use when the output has nothing in it.
 * @returns At most three lines joined with spaces.
 */
export function tailError(output: string, fallback: string): string {
	const lines = output
		.split(/\r\n|\n|\r/)
		.map((l) => l.replace(/[\u2500-\u257f]+/g, " ").replace(/\s+/g, " ").trim())
		.filter(Boolean);
	const real = lines.filter((l) => !NOISE.test(l));
	const named = real.filter((l) => /error|failed|no matching|could not|not found|unsupported|requires/i.test(l));
	const picked = (named.length > 0 ? named : real.length > 0 ? real : lines).slice(-3);
	return picked.join(" ").slice(0, 400) || fallback;
}

/**
 * Tells whether a failure was the disk or the user's quota running out, in which case trying the
 * next engine would only fail the same way.
 * @param output Output of the failed command.
 * @returns True when the output reports no space left.
 */
export function isOutOfSpace(output: string): boolean {
	return NO_SPACE.test(output);
}

/**
 * Asks a Python interpreter for its version.
 * @param run Subprocess runner.
 * @param python Interpreter command or path.
 * @returns The `major.minor` version, or undefined when it could not be read.
 */
export async function pythonVersion(run: CommandRunner, python: string): Promise<string | undefined> {
	const res = await run(python, ["-c", "import sys; print('%d.%d' % sys.version_info[:2])"]);
	const match = res.code === 0 ? /^(\d+\.\d+)\s*$/m.exec(res.output) : null;
	return match?.[1];
}

/**
 * Finds a Python interpreter whose version an engine supports: the given one, or else `python3.X`
 * for each supported version, then `python3`, and last one fetched with `managed`.
 * @param spec Engine whose supported versions to match.
 * @param options `python` to check only that interpreter, the runner, probe, a version cache shared between engines, and `managed` to fetch a Python when none fits.
 * @returns The interpreter to use, or an error explaining which versions are needed and what was found.
 */
export async function choosePython(
	spec: ManagedEngineSpec,
	options: {
		python?: string;
		run: CommandRunner;
		probe: (command: string) => boolean;
		versions?: Map<string, string | undefined>;
		managed?: ManagedPython;
	},
): Promise<{ python: string } | { error: string }> {
	const versions = options.versions ?? new Map<string, string | undefined>();
	const candidates = options.python ? [options.python] : [...spec.pythons.map((v) => `python${v}`), "python3"];
	const found: string[] = [];
	for (const candidate of candidates) {
		if (!options.python && !options.probe(candidate)) continue;
		if (!versions.has(candidate)) versions.set(candidate, await pythonVersion(options.run, candidate));
		const version = versions.get(candidate);
		if (version && spec.pythons.includes(version)) return { python: candidate };
		found.push(version ? `${candidate} is ${version}` : `${candidate} did not run`);
	}
	if (!options.python && options.managed) {
		const fetched = await options.managed(spec.pythons[0]);
		if ("python" in fetched) return fetched;
		found.push(fetched.error);
	}
	const seen = found.length > 0 ? found.join(", ") : "no python3 was found";
	return {
		error: `needs Python ${spec.pythons.join(", ")} (${seen}). Install Python ${spec.pythons[0]}, for example with "uv python install ${spec.pythons[0]}", or pass --python <path>`,
	};
}

/**
 * Installs missing PyPI folding engines into isolated Python virtual environments under
 * `<dataDir>/engines/<key>/`. Failures on one engine are logged and reported without stopping others.
 * @param dataDir `fold-server` data directory.
 * @param options Filtering, upgrade, logging, and test hooks.
 * @returns Lists of installed, skipped, and failed engine keys.
 */
export async function installManagedEngines(
	dataDir: string,
	options: InstallEnginesOptions = {},
): Promise<InstallEnginesReport> {
	const log = options.log ?? (() => {});
	const run = options.run ?? defaultRun;
	const probe = options.probe ?? canRun;
	const upgrade = options.upgrade ?? false;

	const specs = (options.only ?? [])
		.map(findManagedEngine)
		.filter((spec, index, all): spec is ManagedEngineSpec => Boolean(spec) && all.indexOf(spec) === index);

	const report: InstallEnginesReport = { installed: [], skipped: [], failed: [] };
	if (specs.length === 0) return report;

	const toInstall: ManagedEngineSpec[] = [];
	for (const spec of specs) {
		const managed = managedEngineBin(dataDir, spec);
		if (!upgrade && (probe(spec.bin) || probe(managed))) {
			report.skipped.push(spec.key);
		} else {
			toInstall.push(spec);
		}
	}
	if (toInstall.length === 0) {
		log("All managed folding engines are already installed.");
		return report;
	}

	mkdirSync(join(dataDir, "engines"), { recursive: true, mode: 0o700 });
	const tmpDir = join(dataDir, "engines", ".tmp");
	mkdirSync(tmpDir, { recursive: true, mode: 0o700 });
	try {
		const fetched = new Map<string, Promise<{ python: string } | { error: string }>>();
		const fetchPython = options.managedPython ?? uvPythonFetcher(dataDir, run, log);
		const managed: ManagedPython = (version) => {
			if (!fetched.has(version)) fetched.set(version, fetchPython(version));
			return fetched.get(version)!;
		};
		await installEach(dataDir, toInstall, report, { log, run, probe, python: options.python, tmpDir, managed });
	} finally {
		rmSync(tmpDir, { recursive: true, force: true });
	}
	return report;
}

function uvPythonFetcher(dataDir: string, run: CommandRunner, log: (message: string) => void): ManagedPython {
	return async (version) => {
		try {
			log(`No Python ${version} on this system, so fold-server is downloading one with uv into ${dataDir}/tools...`);
			const uv = await ensureUv(dataDir, { run });
			return await uvManagedPython(uv, version, dataDir, run);
		} catch (error) {
			return { error: error instanceof Error ? error.message : String(error) };
		}
	};
}

async function installEach(
	dataDir: string,
	toInstall: ManagedEngineSpec[],
	report: InstallEnginesReport,
	ctx: {
		log: (message: string) => void;
		run: CommandRunner;
		probe: (command: string) => boolean;
		python?: string;
		tmpDir: string;
		managed: ManagedPython;
	},
): Promise<void> {
	const { log, run } = ctx;
	const env = { TMPDIR: ctx.tmpDir };
	const versions = new Map<string, string | undefined>();
	for (const spec of toInstall) {
		const venvDir = managedEngineVenvDir(dataDir, spec.key);
		const pipBin = join(venvDir, "bin", "pip");

		const chosen = await choosePython(spec, { python: ctx.python, run, probe: ctx.probe, versions, managed: ctx.managed });
		if ("error" in chosen) {
			log(`Warning: could not install ${spec.label}: it ${chosen.error}.`);
			report.failed.push({ key: spec.key, error: `${spec.label} ${chosen.error}` });
			continue;
		}
		log(`Installing ${spec.label} into ${venvDir} with ${chosen.python}...`);

		const legacy = (spec.legacyBins ?? []).some((name) => existsSync(join(venvDir, "bin", name)));
		if (legacy && !existsSync(managedEngineBin(dataDir, spec))) {
			log(`Replacing the earlier ${spec.label} install in ${venvDir}.`);
			rmSync(venvDir, { recursive: true, force: true });
		}
		if (existsSync(pipBin)) {
			const venvVersion = await pythonVersion(run, join(venvDir, "bin", "python"));
			const usable = venvVersion !== undefined && spec.pythons.includes(venvVersion);
			if (!usable && !existsSync(managedEngineBin(dataDir, spec))) rmSync(venvDir, { recursive: true, force: true });
		}
		if (!existsSync(pipBin)) {
			const venvRes = await run(chosen.python, ["-m", "venv", venvDir], env);
			if (venvRes.code !== 0) {
				const error = tailError(venvRes.output, `${chosen.python} -m venv failed (exit ${venvRes.code})`);
				log(`Warning: could not create venv for ${spec.label}: ${error}`);
				report.failed.push({ key: spec.key, error });
				continue;
			}
		}

		const pipArgs = ["install", "--no-input", "--no-cache-dir", "--upgrade", ...spec.packages];
		const pipRes = await run(pipBin, pipArgs, env);
		if (pipRes.code !== 0) {
			const outOfSpace = isOutOfSpace(pipRes.output);
			const error = outOfSpace
				? `out of disk space or quota while installing (${tailError(pipRes.output, "no space left")})`
				: tailError(pipRes.output, `pip install failed (exit ${pipRes.code})`);
			if (!existsSync(managedEngineBin(dataDir, spec))) rmSync(venvDir, { recursive: true, force: true });
			log(`Warning: could not install ${spec.label}: ${error}`);
			report.failed.push({ key: spec.key, error });
			if (outOfSpace) {
				const rest = toInstall.slice(toInstall.indexOf(spec) + 1);
				for (const skipped of rest) {
					report.failed.push({ key: skipped.key, error: "not tried: the disk or quota is full" });
				}
				log(`Stopped: the disk or your quota is full. Free several GB per engine and run "fold-server engines install" again. The half-installed ${spec.label} was removed.`);
				break;
			}
			continue;
		}

		const binPath = managedEngineBin(dataDir, spec);
		if (spec.script) {
			try {
				writeFileSync(binPath, spec.script(join(venvDir, "bin", "python")));
				chmodSync(binPath, 0o755);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				log(`Warning: could not write ${binPath}: ${message}`);
				report.failed.push({ key: spec.key, error: `could not write ${binPath}: ${message}` });
				continue;
			}
		}
		log(`Installed ${spec.label} (${binPath}).`);
		report.installed.push(spec.key);
	}
}
