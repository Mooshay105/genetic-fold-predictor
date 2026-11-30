import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { JobChain } from "../../utils/fold-server-api";

/** How to run the `boltz` command. */
export type BoltzOptions = {
	/** Path or name of the `boltz` executable. */
	command: string;
	/** Hardware Boltz runs on. */
	accelerator: "gpu" | "cpu";
	/** Whether to build MSAs with the public ColabFold server, which sends sequences off this machine. */
	msaServer: boolean;
	/** Folder that holds each job's temporary input and output. */
	workDir: string;
	/**
	 * Most RAM one job may use, as a systemd size such as `75%` or `6G`.
	 * When set, Boltz runs in its own systemd scope: memory over the limit is
	 * moved to swap, and only when swap is full or missing is that job killed,
	 * never fold-server itself.
	 */
	memoryLimit?: string;
	/** Receives Boltz's console output as it arrives, tagged with the job ID. */
	onOutput?: (id: string, chunk: string) => void;
	/** Called once Boltz exits, so a partial output line can be flushed. */
	onExit?: (id: string) => void;
	/** Milliseconds to wait after SIGTERM before sending SIGKILL on abort. */
	abortKillMs?: number;
};

/** Folds a job's chains and returns the mmCIF text; rejects when aborted or when Boltz fails. */
export type Runner = (id: string, chains: JobChain[], signal: AbortSignal) => Promise<string>;

/** Number of trailing Boltz output characters kept for error messages. */
const LOG_TAIL = 2000;

/** Milliseconds to wait after SIGTERM before escalating to SIGKILL when aborting a job. */
const ABORT_KILL_MS = 5_000;

/**
 * Writes chains as a Boltz input YAML file. Without the MSA server, protein
 * chains use `msa: empty` (single-sequence mode), matching the site.
 * @param chains The chains to fold.
 * @param msaServer Whether Boltz will fetch MSAs itself.
 * @returns The YAML text.
 */
export function toBoltzYaml(chains: JobChain[], msaServer: boolean): string {
	const lines = ["version: 1", "sequences:"];
	for (const chain of chains) {
		lines.push(`  - ${chain.type}:`, `      id: ${JSON.stringify(chain.id)}`, `      sequence: ${JSON.stringify(chain.sequence)}`);
		if (chain.type === "protein" && !msaServer) lines.push("      msa: empty");
	}
	return `${lines.join("\n")}\n`;
}

/**
 * Finds the top-ranked structure Boltz wrote somewhere under a folder.
 * @param dir The `--out_dir` given to Boltz.
 * @returns The path to the `_model_0.cif` file, or undefined when there is none or the folder is missing.
 */
export function findModel(dir: string): string | undefined {
	if (!existsSync(dir)) return undefined;
	for (const entry of readdirSync(dir, { withFileTypes: true, recursive: true })) {
		if (entry.isFile() && entry.name.endsWith("_model_0.cif")) {
			return join(entry.parentPath, entry.name);
		}
	}
	return undefined;
}

/**
 * Reads the interpreter a script names on its first line, such as the venv
 * Python in a pip-installed `boltz`.
 * @param path Path to the script.
 * @returns The interpreter path, or undefined when there is no `#!` line.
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
 * @param command The command fold-server tried to run.
 * @returns A message saying what is missing and how to fix it.
 */
export function missingBoltzMessage(command: string): string {
	if (command.includes("/") && existsSync(command)) {
		const interpreter = shebangInterpreter(command);
		if (interpreter && !existsSync(interpreter)) {
			return `"${command}" exists, but the Python it starts (${interpreter}) does not. This happens when a venv is moved or renamed; recreate the venv where it now lives.`;
		}
	}
	return `Could not find "${command}". Install Boltz with "pip install boltz" or pass --boltz.`;
}

/**
 * Checks a `--max-memory` value.
 * @param value What the user passed.
 * @returns The systemd size (such as `75%` or `6G`), or undefined for `off`; throws when the value is not a size.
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
 * Wraps a command so it runs in a new systemd user scope with a RAM limit;
 * memory over it is moved to swap instead of killing the command.
 * @param command The command to run.
 * @param args Its arguments.
 * @param limit The `MemoryMax` value, or undefined to run the command as is.
 * @returns The command and arguments to spawn.
 */
export function limitMemory(command: string, args: string[], limit: string | undefined): [string, string[]] {
	if (!limit) return [command, args];
	return ["systemd-run", ["--user", "--scope", "--quiet", "--collect", "-p", `MemoryMax=${limit}`, "--", command, ...args]];
}

/**
 * Checks that `systemd-run --user --scope` works here, which needs systemd and
 * a user session bus.
 * @param run Runs a command and returns its exit status; defaults to running it for real.
 * @returns True when memory-limited scopes can be made.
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
 * Builds the arguments for `boltz predict`.
 * @param input Path to the YAML input file.
 * @param outDir Folder Boltz writes into.
 * @param options How to run Boltz.
 * @returns The argument list.
 */
export function boltzArgs(input: string, outDir: string, options: BoltzOptions): string[] {
	return [
		"predict",
		input,
		"--out_dir",
		outDir,
		"--output_format",
		"mmcif",
		"--recycling_steps",
		"3",
		"--diffusion_samples",
		"1",
		"--accelerator",
		options.accelerator,
		"--override",
		...(options.msaServer ? ["--use_msa_server"] : []),
	];
}

/**
 * Makes a runner that folds each job with the local `boltz predict` command.
 * @param options How to run Boltz.
 * @returns The runner.
 */
export function boltzRunner(options: BoltzOptions): Runner {
	return (id, chains, signal) =>
		new Promise((resolve, reject) => {
			const dir = join(options.workDir, id);
			rmSync(dir, { recursive: true, force: true });
			mkdirSync(dir, { recursive: true });
			const input = join(dir, `${id}.yaml`);
			writeFileSync(input, toBoltzYaml(chains, options.msaServer));

			let log = "";
			const [program, args] = limitMemory(options.command, boltzArgs(input, join(dir, "out"), options), options.memoryLimit);
			const child = spawn(program, args, {
				stdio: ["ignore", "pipe", "pipe"],
				detached: true,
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
			};
			child.stdout.on("data", collect);
			child.stderr.on("data", collect);

			let settled = false;
			const finish = (error?: Error, text?: string) => {
				if (settled) return;
				settled = true;
				if (forceKill) clearTimeout(forceKill);
				signal.removeEventListener("abort", kill);
				options.onExit?.(id);
				rmSync(dir, { recursive: true, force: true });
				if (error) reject(error);
				else resolve(text ?? "");
			};

			child.on("error", (error: NodeJS.ErrnoException) => {
				if (error.code === "ENOENT") {
					finish(new Error(missingBoltzMessage(options.command)));
				} else {
					finish(error);
				}
			});
			child.on("close", (code, exitSignal) => {
				if (signal.aborted) return finish(new Error("aborted"));
				if (exitSignal === "SIGKILL" || exitSignal === "SIGTERM" || code === 137) {
					const limit = options.memoryLimit ? ` (the RAM limit is ${options.memoryLimit})` : "";
					return finish(new Error(`Boltz was killed, most likely for running out of memory and swap${limit}. Add more swap, try fewer or shorter chains, or change --max-memory.`));
				}
				try {
					const model = code === 0 ? findModel(join(dir, "out")) : undefined;
					if (!model) {
						const tail = log.trim().split(/\r\n|\n|\r/).slice(-5).join("\n");
						return finish(new Error(`Boltz exited with code ${code}. ${tail}`.trim()));
					}
					finish(undefined, readFileSync(model, "utf8"));
				} catch (error) {
					finish(error instanceof Error ? error : new Error(String(error)));
				}
			});
		});
}
