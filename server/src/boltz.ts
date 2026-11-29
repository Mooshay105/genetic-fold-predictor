import { spawn } from "node:child_process";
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
	/** Receives Boltz's console output as it arrives, tagged with the job ID. */
	onOutput?: (id: string, chunk: string) => void;
	/** Called once Boltz exits, so a partial output line can be flushed. */
	onExit?: (id: string) => void;
};

/** Folds a job's chains and returns the mmCIF text; rejects when aborted or when Boltz fails. */
export type Runner = (id: string, chains: JobChain[], signal: AbortSignal) => Promise<string>;

/** Number of trailing Boltz output characters kept for error messages. */
const LOG_TAIL = 2000;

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
		lines.push(`  - ${chain.type}:`, `      id: ${chain.id}`, `      sequence: ${chain.sequence}`);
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
			const child = spawn(options.command, boltzArgs(input, join(dir, "out"), options), {
				stdio: ["ignore", "pipe", "pipe"],
				detached: true,
			});
			const kill = () => {
				try {
					if (child.pid) process.kill(-child.pid, "SIGTERM");
				} catch {}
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
			child.on("close", (code) => {
				signal.removeEventListener("abort", kill);
				if (signal.aborted) return finish(new Error("aborted"));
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
