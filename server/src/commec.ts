import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ScreeningProvider } from "../../utils/biosecurity";
import { COMMEC_PROVIDER, COMMEC_REPORT_SUFFIX, commecArgs, commecPrecheck, commecQueryName, parseCommecOutput } from "./commec-contract";

/** Runs one commec command. Resolves with the exit code; rejects when the process cannot start. */
export type CommecRunner = (command: string, args: string[], signal: AbortSignal) => Promise<number>;

/** Settings for the local commec screener. */
export type CommecOptions = {
	/** The `commec` executable, from the screener's own environment. */
	command: string;
	/** Directory of commec reference databases (`commec screen --databases`). */
	databases: string;
	/** Scratch directory; each screen uses and then removes its own subdirectory. */
	workDir: string;
	/** Threads for `commec screen --threads`. */
	threads?: number;
	/** Process runner, replaced by a fake in tests. */
	run?: CommecRunner;
};

/**
 * Starts commec without a shell, discarding its output so sequences never reach the server log.
 * @param command The executable.
 * @param args Its arguments.
 * @param signal Stops the process when aborted.
 * @returns The exit code.
 */
export function spawnCommec(command: string, args: string[], signal: AbortSignal): Promise<number> {
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { stdio: "ignore", signal });
		child.on("error", reject);
		child.on("close", (code) => resolve(code ?? -1));
	});
}

/**
 * Creates the local commec screening provider. Each screen writes a FASTA with neutral query
 * names (`q1`, `q2`, ...), runs `commec screen`, reads the single `*.output.json` it writes and
 * removes every file afterwards. Any failure or unexpected output blocks the job as unavailable.
 * @param options Command, databases, scratch directory and runner.
 * @returns A provider for the background screening policy.
 */
export function commecProvider(options: CommecOptions): ScreeningProvider {
	const run = options.run ?? spawnCommec;
	return {
		name: COMMEC_PROVIDER,
		async screen(request, signal) {
			const blocked = commecPrecheck(request);
			if (blocked) return blocked;
			const screenable = request.sequences;
			if (!screenable.length) throw new Error("No sequences to screen.");
			const dir = join(options.workDir, randomUUID());
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			try {
				const expected = screenable.map(({ type, sequence }) => ({ type, length: sequence.length }));
				const fasta = join(dir, "input.fasta");
				writeFileSync(fasta, screenable.map((chain, index) => `>${commecQueryName(index)}\n${chain.sequence.toUpperCase()}\n`).join(""), { mode: 0o600 });
				const output = join(dir, "out");
				mkdirSync(output, { mode: 0o700 });
				const code = await run(options.command, commecArgs(fasta, options.databases, join(output, "query"), options.threads), signal);
				if (code !== 0) return { allowed: false, reason: "The screener did not finish.", provider: COMMEC_PROVIDER, unavailable: true };
				const files = readdirSync(output, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(COMMEC_REPORT_SUFFIX));
				if (files.length !== 1) return { allowed: false, reason: "The screener gave no readable result.", provider: COMMEC_PROVIDER, unavailable: true };
				const results = parseCommecOutput(readFileSync(join(output, files[0]), "utf8"), expected);
				if (!results) return { allowed: false, reason: "The screener gave no readable result.", provider: COMMEC_PROVIDER, unavailable: true };
				const values = [...results.values()];
				if (values.includes("refuse")) {
					return { allowed: false, reason: "This job was refused by biosecurity screening. Contact the server operator if you think this is wrong.", provider: COMMEC_PROVIDER };
				}
				if (values.includes("unknown")) return { allowed: false, reason: "The screener could not judge every sequence.", provider: COMMEC_PROVIDER, unavailable: true };
				return { allowed: true, provider: COMMEC_PROVIDER };
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	};
}
