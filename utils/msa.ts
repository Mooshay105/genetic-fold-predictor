import { CustomMsa } from "./types";

/**
 * Counts the number of aligned sequences in an `.a3m` or `.csv` MSA file.
 */
export function countMsaSequences(content: string, format: "a3m" | "csv"): number {
	const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	if (format === "a3m") {
		return lines.filter((l) => l.startsWith(">")).length;
	}
	if (lines.length <= 1) return 0;
	const hasHeader = /^key\s*,\s*sequence/i.test(lines[0]);
	return hasHeader ? lines.length - 1 : lines.length;
}

/**
 * Validates and parses an uploaded `.a3m` or `.csv` alignment file.
 */
export function parseCustomMsa(
	content: string,
	fileName?: string,
): { ok: true; msa: CustomMsa; depth: number } | { ok: false; message: string } {
	const trimmed = content.trim();
	if (!trimmed) return { ok: false, message: "MSA file is empty." };
	const lower = (fileName ?? "").toLowerCase();
	let format: "a3m" | "csv";
	if (lower.endsWith(".csv") || /^key\s*,\s*sequence/i.test(trimmed)) {
		format = "csv";
	} else if (lower.endsWith(".a3m") || lower.endsWith(".fas") || lower.endsWith(".fasta") || trimmed.startsWith(">")) {
		format = "a3m";
	} else {
		return { ok: false, message: "Unrecognized MSA format. Upload an .a3m (FASTA/A3M) or .csv (key,sequence) file." };
	}
	const depth = countMsaSequences(trimmed, format);
	if (depth < 1) {
		return { ok: false, message: `No aligned sequences found in ${format.toUpperCase()} file.` };
	}
	return {
		ok: true,
		msa: { format, content: `${trimmed}\n`, ...(fileName ? { name: fileName } : {}) },
		depth,
	};
}
