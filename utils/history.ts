import { ConfidenceMetrics, RunProvenance, StructureModel } from "./types";

/** One saved local prediction entry kept in browser history so cloud runs survive refresh. */
export type LocalRunRecord = {
	/** Unique run ID. */
	id: string;
	/** User-visible target name. */
	name: string;
	/** Number of chains folded. */
	chains: number;
	/** Total residue count. */
	residues: number;
	/** Models returned (top model or full ensemble). */
	models: StructureModel[];
	/** Reproducibility provenance. */
	provenance: RunProvenance;
	/** Quick summary metrics from the top model. */
	summary?: {
		meanPlddt?: number;
		ptm?: number;
		iptm?: number;
		confidenceScore?: number;
	};
};

const HISTORY_KEY = "gfp-run-history-v1";
const MAX_HISTORY_ENTRIES = 12;
const MAX_STORED_BYTES = 3_500_000;

/**
 * Extracts compact summary numbers from a model's confidence metrics.
 */
export function summarizeConfidence(confidence?: ConfidenceMetrics): LocalRunRecord["summary"] {
	if (!confidence) return undefined;
	const summary: NonNullable<LocalRunRecord["summary"]> = {};
	if (confidence.complexPlddt !== undefined) summary.meanPlddt = confidence.complexPlddt;
	if (confidence.ptm !== undefined) summary.ptm = confidence.ptm;
	if (confidence.iptm !== undefined) summary.iptm = confidence.iptm;
	if (confidence.confidenceScore !== undefined) summary.confidenceScore = confidence.confidenceScore;
	return Object.keys(summary).length > 0 ? summary : undefined;
}

/** Loads saved prediction history from a Web Storage instance (defaults to `localStorage`). */
export function loadRunHistory(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): LocalRunRecord[] {
	if (!storage) return [];
	try {
		const raw = storage.getItem(HISTORY_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		return parsed.filter(
			(item): item is LocalRunRecord =>
				typeof item === "object" &&
				item !== null &&
				typeof (item as LocalRunRecord).id === "string" &&
				typeof (item as LocalRunRecord).name === "string" &&
				Array.isArray((item as LocalRunRecord).models) &&
				(item as LocalRunRecord).models.length > 0,
		);
	} catch {
		return [];
	}
}

/**
 * Persists prediction history, trimming oldest entries if storage budget would be exceeded.
 */
export function saveRunHistory(
	records: LocalRunRecord[],
	storage: Pick<Storage, "setItem" | "removeItem"> | undefined = globalThis.localStorage,
): LocalRunRecord[] {
	const trimmed = records.slice(0, MAX_HISTORY_ENTRIES);
	if (!storage) return trimmed;
	let current = trimmed;
	while (current.length > 0) {
		const encoded = JSON.stringify(current);
		if (encoded.length <= MAX_STORED_BYTES) {
			try {
				storage.setItem(HISTORY_KEY, encoded);
				return current;
			} catch {
				// Storage quota exceeded: drop oldest entry and retry
			}
		}
		current = current.slice(0, -1);
	}
	try {
		storage.removeItem(HISTORY_KEY);
	} catch {}
	return [];
}

/** Prepends a new run record and persists it. */
export function appendRunHistory(
	current: LocalRunRecord[],
	record: LocalRunRecord,
	storage?: Pick<Storage, "setItem" | "removeItem">,
): LocalRunRecord[] {
	const deduped = current.filter((item) => item.id !== record.id);
	return saveRunHistory([record, ...deduped], storage);
}

/** Removes one run record by ID and persists the update. */
export function deleteRunHistory(
	current: LocalRunRecord[],
	id: string,
	storage?: Pick<Storage, "setItem" | "removeItem">,
): LocalRunRecord[] {
	return saveRunHistory(
		current.filter((item) => item.id !== id),
		storage,
	);
}
