import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ScreeningDecision, ScreeningProvider, ScreeningRequest, ScreeningSequence } from "../../utils/biosecurity";

/** Provider name recorded with each commec decision. */
export const COMMEC_PROVIDER = "commec";

/**
 * Shortest DNA sequence commec screens. IBBIS (email, 18 December 2026): inputs must be
 * longer than 41 bp of DNA, or the equivalent translated amino acids.
 */
export const COMMEC_MIN_DNA = 42;

/**
 * Whether the installed commec release screens protein directly. IBBIS (18 December 2026):
 * protein input is an upcoming feature (ibbis-bio/common-mechanism pull request 164) and the
 * `--protein` flag on the wiki was premature. Keep this false until a release documents it.
 */
export const COMMEC_PROTEIN_SUPPORTED = false;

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

/** The outcome of one query in commec's JSON output. */
export type CommecQueryResult = "pass" | "refuse" | "unknown";

/**
 * Builds the `commec screen` arguments, using only flags in the IBBIS Command Line Usage wiki:
 * the FASTA file, `--databases`, `--output` and `--threads`.
 * @param fasta Input FASTA path.
 * @param databases Reference database directory.
 * @param output Output prefix.
 * @param threads Optional thread count.
 * @returns Arguments for the `commec` command.
 */
export function commecArgs(fasta: string, databases: string, output: string, threads?: number): string[] {
	return ["screen", fasta, "--databases", databases, "--output", output, ...(threads ? ["--threads", String(threads)] : [])];
}

/**
 * Maps a commec screen status to a decision. Only an explicit pass clears a query. Flags,
 * warnings and mixed results are refused for the operator to review; errors, skips and
 * unrecognised values mean the query was not judged.
 * @param status The query's `screen_status` value.
 * @returns `pass`, `refuse` or `unknown`.
 */
export function commecStatus(status: unknown): CommecQueryResult {
	if (typeof status !== "string") return "unknown";
	const value = status.trim().toLowerCase();
	if (value === "pass") return "pass";
	if (["flag", "warning", "warn", "mixed"].includes(value)) return "refuse";
	return "unknown";
}

/**
 * Reads per-query statuses from commec's JSON output. The documented example keys entries by
 * query name, each with `query` and `status.screen_status`; a top-level `queries` object is
 * also accepted. Every expected query must appear exactly once.
 * @param text The JSON file's contents.
 * @param expected Query names written to the FASTA.
 * @returns The status for each expected query, or null when the output is missing or ambiguous.
 */
export function parseCommecOutput(text: string, expected: readonly string[]): Map<string, CommecQueryResult> | null {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	if (!data || typeof data !== "object" || Array.isArray(data)) return null;
	const root = data as Record<string, unknown>;
	const entries = root.queries && typeof root.queries === "object" && !Array.isArray(root.queries)
		? (root.queries as Record<string, unknown>)
		: root;
	const found = new Map<string, CommecQueryResult>();
	for (const [key, value] of Object.entries(entries)) {
		if (!value || typeof value !== "object" || Array.isArray(value)) continue;
		const entry = value as { query?: unknown; status?: { screen_status?: unknown } };
		const name = typeof entry.query === "string" ? entry.query : key;
		if (!expected.includes(name)) continue;
		if (found.has(name)) return null;
		found.set(name, commecStatus(entry.status?.screen_status));
	}
	return expected.every((name) => found.has(name)) ? found : null;
}

/**
 * Builds a note for chains too short for commec to screen, which are allowed without screening.
 * @param sequences The job's sequences.
 * @returns A user-facing note, or undefined when every sequence is long enough to screen.
 */
export function commecShortNote(sequences: readonly ScreeningSequence[]): string | undefined {
	const short = sequences.filter((chain) => chain.type === "dna" && chain.sequence.length < COMMEC_MIN_DNA);
	if (!short.length) return undefined;
	if (short.length === 1) return `Chain ${short[0].id} is shorter than ${COMMEC_MIN_DNA} bases and was not screened.`;
	return `Chains ${short.map((chain) => chain.id).join(", ")} are shorter than ${COMMEC_MIN_DNA} bases and were not screened.`;
}

/**
 * Checks which sequences commec can screen, before anything runs.
 * @param request The job's sequences.
 * @returns A decision when the job cannot be screened, or null to go ahead.
 */
export function commecPrecheck(request: ScreeningRequest): ScreeningDecision | null {
	const unavailable = (reason: string): ScreeningDecision => ({ allowed: false, reason, provider: COMMEC_PROVIDER, unavailable: true });
	for (const chain of request.sequences) {
		if (chain.type === "protein" && !COMMEC_PROTEIN_SUPPORTED) {
			return unavailable("This server's screener cannot check protein sequences yet, so protein jobs are paused. Contact the server operator.");
		}
		if (chain.type === "rna") return unavailable("This server's screener cannot check RNA sequences yet. Contact the server operator.");
	}
	return null;
}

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
			const screenable = request.sequences.filter((chain) => !(chain.type === "dna" && chain.sequence.length < COMMEC_MIN_DNA));
			const note = commecShortNote(request.sequences);
			if (!screenable.length) return { allowed: true, provider: COMMEC_PROVIDER, ...(note ? { note } : {}) };
			const dir = join(options.workDir, randomUUID());
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			try {
				const names = screenable.map((_, index) => "q" + (index + 1));
				const fasta = join(dir, "input.fasta");
				writeFileSync(fasta, screenable.map((chain, index) => `>${names[index]}\n${chain.sequence.toUpperCase()}\n`).join(""), { mode: 0o600 });
				const output = join(dir, "out");
				mkdirSync(output, { mode: 0o700 });
				const code = await run(options.command, commecArgs(fasta, options.databases, join(output, "query"), options.threads), signal);
				if (code !== 0) return { allowed: false, reason: "The screener did not finish.", provider: COMMEC_PROVIDER, unavailable: true };
				const files = readdirSync(output, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".output.json"));
				if (files.length !== 1) return { allowed: false, reason: "The screener gave no readable result.", provider: COMMEC_PROVIDER, unavailable: true };
				const results = parseCommecOutput(readFileSync(join(output, files[0]), "utf8"), names);
				if (!results) return { allowed: false, reason: "The screener gave no readable result.", provider: COMMEC_PROVIDER, unavailable: true };
				const values = [...results.values()];
				if (values.includes("refuse")) {
					return { allowed: false, reason: "This job was refused by biosecurity screening. Contact the server operator if you think this is wrong.", provider: COMMEC_PROVIDER };
				}
				if (values.includes("unknown")) return { allowed: false, reason: "The screener could not judge every sequence.", provider: COMMEC_PROVIDER, unavailable: true };
				return { allowed: true, provider: COMMEC_PROVIDER, ...(note ? { note } : {}) };
			} finally {
				rmSync(dir, { recursive: true, force: true });
			}
		},
	};
}
