import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import { canRun } from "./config";
import { DEFAULT_ENGINE_COMMANDS, EngineCommands } from "./engines";

/** Keys in `EngineCommands` that can be installed automatically from PyPI. */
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
};

/** Result of running a subprocess during engine installation. */
export type SubprocessResult = {
	/** Process exit code, or null when terminated by a signal. */
	code: number | null;
	/** Combined trailing output on failure. */
	output: string;
};

/** Runner function signature for subprocess execution (injectable for unit tests). */
export type CommandRunner = (command: string, args: string[]) => Promise<SubprocessResult>;

/** Options for `installManagedEngines`. */
export type InstallEnginesOptions = {
	/** Limit installation to specific engine keys (e.g. `["boltz", "chai1"]`). */
	only?: string[];
	/** Re-run `pip install --upgrade` even when the engine is already present. */
	upgrade?: boolean;
	/** Python executable used to create virtual environments (default `"python3"`). */
	python?: string;
	/** Logger receiving human-readable progress lines. */
	log?: (message: string) => void;
	/** Custom subprocess runner for tests. */
	run?: CommandRunner;
	/** Custom executable availability probe for tests. */
	probe?: (command: string) => boolean;
};

/** Outcome summary returned by `installManagedEngines`. */
export type InstallEnginesReport = {
	/** Engine keys installed in this run. */
	installed: ManagedEngineKey[];
	/** Engine keys skipped because they were already available. */
	skipped: ManagedEngineKey[];
	/** Engine keys whose installation failed, with error summaries. */
	failed: { key: ManagedEngineKey; error: string }[];
};

/** All open-source PyPI engines managed automatically by `fold-server`. */
export const MANAGED_ENGINE_SPECS: readonly ManagedEngineSpec[] = [
	{ key: "boltz", label: "Boltz (Boltz-2 & Boltz-1)", bin: "boltz", packages: ["boltz"] },
	{ key: "chai1", label: "Chai-1", bin: "chai-lab", packages: ["chai_lab"] },
	{ key: "protenix", label: "Protenix", bin: "protenix", packages: ["protenix"] },
	{ key: "openfold3", label: "OpenFold3", bin: "run_openfold", packages: ["openfold3"] },
	{ key: "esmfold", label: "ESMFold", bin: "esm-fold", packages: ["fair-esm[esmfold]"] },
];

const SPEC_BY_KEY = new Map<string, ManagedEngineSpec>(MANAGED_ENGINE_SPECS.map((s) => [s.key, s]));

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
 * Resolves the effective CLI command for every local engine, preferring explicit CLI flags,
 * then executables on `PATH`, then managed venvs under `<dataDir>/engines/`.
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
		if (explicit) return explicit;
		const fallback = DEFAULT_ENGINE_COMMANDS[key];
		if (probe(fallback)) return fallback;
		const spec = SPEC_BY_KEY.get(key);
		if (spec) {
			const managed = managedEngineBin(dataDir, spec);
			if (probe(managed)) return managed;
		}
		return fallback;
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

function defaultRun(command: string, args: string[]): Promise<SubprocessResult> {
	return new Promise((resolve) => {
		let output = "";
		const child = spawn(command, args, { stdio: ["ignore", "pipe", "pipe"] });
		const collect = (chunk: Buffer) => {
			output = (output + chunk.toString()).slice(-2000);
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

function tailError(output: string, fallback: string): string {
	const lines = output
		.trim()
		.split(/\r\n|\n|\r/)
		.map((l) => l.trim())
		.filter(Boolean);
	return lines.slice(-3).join(" ") || fallback;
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
	const python = options.python ?? "python3";
	const upgrade = options.upgrade ?? false;

	const specs = options.only && options.only.length > 0
		? options.only
				.map((name) => {
					const normalized = name.toLowerCase();
					if (normalized === "boltz2" || normalized === "boltz1") return SPEC_BY_KEY.get("boltz");
					return SPEC_BY_KEY.get(normalized);
				})
				.filter((s, idx, arr): s is ManagedEngineSpec => Boolean(s) && arr.indexOf(s) === idx)
		: [...MANAGED_ENGINE_SPECS];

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

	if (!probe(python)) {
		const error = `Could not find "${python}" to create virtual environments.`;
		log(`Warning: ${error} Skipping automatic engine installs.`);
		for (const spec of toInstall) {
			report.failed.push({ key: spec.key, error });
		}
		return report;
	}

	mkdirSync(join(dataDir, "engines"), { recursive: true, mode: 0o700 });

	for (const spec of toInstall) {
		const venvDir = managedEngineVenvDir(dataDir, spec.key);
		const pipBin = join(venvDir, "bin", "pip");
		log(`Installing ${spec.label} into ${venvDir}...`);

		if (!existsSync(pipBin)) {
			const venvRes = await run(python, ["-m", "venv", venvDir]);
			if (venvRes.code !== 0) {
				const error = tailError(venvRes.output, `${python} -m venv failed (exit ${venvRes.code})`);
				log(`Warning: could not create venv for ${spec.label}: ${error}`);
				report.failed.push({ key: spec.key, error });
				continue;
			}
		}

		const pipArgs = ["install", "--no-input", "--upgrade", ...spec.packages];
		const pipRes = await run(pipBin, pipArgs);
		if (pipRes.code !== 0) {
			const error = tailError(pipRes.output, `pip install failed (exit ${pipRes.code})`);
			log(`Warning: could not install ${spec.label}: ${error}`);
			report.failed.push({ key: spec.key, error });
			continue;
		}

		const binPath = managedEngineBin(dataDir, spec);
		log(`Installed ${spec.label} (${binPath}).`);
		report.installed.push(spec.key);
	}

	return report;
}
