import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { ScreeningDecision, ScreeningProvider, ScreeningRequest } from "../../utils/biosecurity";

/** Provider name recorded with each commec decision. */
export const COMMEC_PROVIDER = "commec-strict-v2";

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

type ExpectedQuery = {
	type: ScreeningRequest["sequences"][number]["type"];
	length: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
	return !!value && typeof value === "object" && !Array.isArray(value);
}

export function parseCommecOutput(text: string, expected: readonly ExpectedQuery[]): Map<string, CommecQueryResult> | null {
	let data: unknown;
	try {
		data = JSON.parse(text);
	} catch {
		return null;
	}
	if (!isRecord(data) || !expected.length) return null;
	const versioned = "commec_info" in data || "query_info" in data || "database_info" in data;
	const summary = data.query_info;
	if (versioned) {
		if (!isRecord(data.commec_info) || data.commec_info.json_output_version !== "0.6") return null;
		if (!isRecord(summary) || summary.number_of_queries !== expected.length) return null;
	}
	const entries = versioned || "queries" in data ? data.queries : data;
	if (!isRecord(entries) || Object.keys(entries).length !== expected.length) return null;
	const found = new Map<string, CommecQueryResult>();
	let screenedLength = 0;
	for (const [index, query] of expected.entries()) {
		const name = "q" + (index + 1);
		const entry = entries[name];
		if (!isRecord(entry) || entry.query !== name || entry.length !== query.length) return null;
		if (query.type === "protein") {
			if (!versioned || entry.is_protein !== true) return null;
		} else if (query.type !== "dna" || ("is_protein" in entry && entry.is_protein !== false)) {
			return null;
		}
		if (!isRecord(entry.status)) return null;
		const status = entry.status.screen_status;
		if (status !== "Skip (too short)" && status !== "Skip (too long)") screenedLength += query.length;
		found.set(name, commecStatus(status));
	}
	if (isRecord(summary) && summary.total_query_length !== screenedLength) return null;
	return found;
}

/**
 * Checks which sequences commec can screen, before anything runs.
 * @param request The job's sequences.
 * @returns A decision when the job cannot be screened, or null to go ahead.
 */
export function commecPrecheck(request: ScreeningRequest): ScreeningDecision | null {
	const unavailable = (reason: string): ScreeningDecision => ({ allowed: false, reason, provider: COMMEC_PROVIDER, unavailable: true });
	for (const chain of request.sequences) {
		if (chain.type === "dna" && chain.sequence.length < COMMEC_MIN_DNA) {
			return unavailable("This server cannot screen every DNA chain in this job.");
		}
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
			const screenable = request.sequences;
			if (!screenable.length) throw new Error("No sequences to screen.");
			const dir = join(options.workDir, randomUUID());
			mkdirSync(dir, { recursive: true, mode: 0o700 });
			try {
				const expected = screenable.map(({ type, sequence }) => ({ type, length: sequence.length }));
				const fasta = join(dir, "input.fasta");
				writeFileSync(fasta, screenable.map((chain, index) => `>q${index + 1}\n${chain.sequence.toUpperCase()}\n`).join(""), { mode: 0o600 });
				const output = join(dir, "out");
				mkdirSync(output, { mode: 0o700 });
				const code = await run(options.command, commecArgs(fasta, options.databases, join(output, "query"), options.threads), signal);
				if (code !== 0) return { allowed: false, reason: "The screener did not finish.", provider: COMMEC_PROVIDER, unavailable: true };
				const files = readdirSync(output, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".output.json"));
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
