import type { ScreeningDecision, ScreeningRequest, ScreeningSequence } from "../../utils/biosecurity";

/** Provider name recorded with each commec decision. */
export const COMMEC_PROVIDER = "commec-strict-v2";

/**
 * Shortest DNA sequence commec screens. IBBIS (email, 18 December 2026): inputs must be
 * longer than 41 bp of DNA, or the equivalent translated amino acids.
 */
export const COMMEC_MIN_DNA = 42;

/** Input types understood by this build, independent of local provider configuration. */
export const COMMEC_INPUTS: readonly ScreeningSequence["type"][] = ["dna"];

/** JSON format version is independent of the commec software version. */
export const COMMEC_REPORT_FORMAT = "0.6";

/** File suffix used to locate the single report for a run. */
export const COMMEC_REPORT_SUFFIX = ".output.json";

export function commecQueryName(index: number): string {
	return "q" + (index + 1);
}

/** The outcome of one query in commec's JSON output. */
export type CommecQueryResult = "pass" | "refuse" | "unknown";

export function commecArgs(fasta: string, databases: string, output: string, threads?: number): string[] {
	return ["screen", fasta, "--databases", databases, "--output", output, ...(threads ? ["--threads", String(threads)] : [])];
}

export function commecStatus(status: unknown): CommecQueryResult {
	if (typeof status !== "string") return "unknown";
	const value = status.trim().toLowerCase();
	if (value === "pass") return "pass";
	if (["flag", "warning", "warn", "mixed"].includes(value)) return "refuse";
	return "unknown";
}

type ExpectedQuery = {
	type: ScreeningSequence["type"];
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
		if (!isRecord(data.commec_info) || data.commec_info.json_output_version !== COMMEC_REPORT_FORMAT) return null;
		if (!isRecord(summary) || summary.number_of_queries !== expected.length) return null;
	}
	const entries = versioned || "queries" in data ? data.queries : data;
	if (!isRecord(entries) || Object.keys(entries).length !== expected.length) return null;
	const found = new Map<string, CommecQueryResult>();
	let screenedLength = 0;
	for (const [index, query] of expected.entries()) {
		const name = commecQueryName(index);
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

export function commecPrecheck(request: ScreeningRequest): ScreeningDecision | null {
	const unavailable = (reason: string): ScreeningDecision => ({ allowed: false, reason, provider: COMMEC_PROVIDER, unavailable: true });
	for (const chain of request.sequences) {
		if (chain.type === "dna" && chain.sequence.length < COMMEC_MIN_DNA) {
			return unavailable("This server cannot screen every DNA chain in this job.");
		}
		if (chain.type === "protein") {
			return unavailable("This server's screener cannot check protein sequences yet, so protein jobs are paused. Contact the server operator.");
		}
		if (chain.type !== "dna") return unavailable("This server's screener cannot check this sequence type. Contact the server operator.");
	}
	return null;
}
