import { HISTORY_KEY } from "./storage-keys";
import { ConfidenceMetrics, RunProvenance, StructureModel } from "./types";

export { HISTORY_KEY };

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

const MAX_HISTORY_ENTRIES = 12;
const MAX_STORED_CHARS = 3_500_000;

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

/**
 * Returns the browser's local storage when the page may use it.
 * @returns `localStorage`, or undefined when storage is missing or blocked.
 */
function browserStorage() {
	try {
		return globalThis.localStorage;
	} catch {
		return undefined;
	}
}

/**
 * Checks that a stored value has every field a history entry needs.
 * @param value One parsed item from storage.
 * @returns True when the value can be shown as a history entry.
 */
function isRecord(value: unknown): value is LocalRunRecord {
	if (!value || typeof value !== "object") return false;
	const item = value as LocalRunRecord;
	return (
		typeof item.id === "string" &&
		typeof item.name === "string" &&
		Number.isSafeInteger(item.chains) &&
		Number.isSafeInteger(item.residues) &&
		typeof item.provenance?.model === "string" &&
		typeof item.provenance.timestamp === "string" &&
		Array.isArray(item.models) &&
		item.models.length > 0 &&
		item.models.every((model) => typeof model?.text === "string" &&
			Number.isSafeInteger(model.index) && (model.format === "cif" || model.format === "pdb"))
	);
}

/**
 * Checks whether saved history can be read right now and is not damaged.
 * @param storage Browser storage or a compatible reader.
 * @returns True when storage exists, a read succeeds and any saved value is a JSON array.
 */
export function historyReadable(storage: Pick<Storage, "getItem"> | undefined = browserStorage()): boolean {
	try {
		if (!storage) return false;
		const raw = storage.getItem(HISTORY_KEY);
		return raw === null || Array.isArray(JSON.parse(raw));
	} catch {
		return false;
	}
}

/**
 * Reads usable records, discarding invalid optional summary values.
 * @param storage Browser storage or a compatible reader.
 * @returns Recent entries, or an empty array when unavailable.
 */
export function loadRunHistory(storage: Pick<Storage, "getItem"> | undefined = browserStorage()): LocalRunRecord[] {
	try {
		const raw = storage?.getItem(HISTORY_KEY);
		if (!raw) return [];
		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];
		const records = parsed.filter(isRecord).slice(0, MAX_HISTORY_ENTRIES);
		for (const record of records) {
			if (!record.summary) continue;
			record.summary = Object.fromEntries(Object.entries(record.summary).filter(([, value]) => Number.isFinite(value)));
		}
		return records;
	} catch {
		return [];
	}
}

type HistoryWriter = Pick<Storage, "setItem" | "removeItem">;

/**
 * Saves the newest entries that fit without erasing previous history on failure.
 * @param records Entries in newest-first order.
 * @param storage Browser storage or a compatible writer.
 * @returns The entries written, or an empty list on failure or explicit clear.
 */
export function saveRunHistory(
	records: LocalRunRecord[],
	storage: HistoryWriter | undefined = browserStorage(),
): LocalRunRecord[] {
	if (!storage) return [];
	if (!records.length) {
		try {
			storage.removeItem(HISTORY_KEY);
		} catch {}
		return [];
	}
	const parts: string[] = [];
	let size = 2;
	for (const record of records.slice(0, MAX_HISTORY_ENTRIES)) {
		const part = JSON.stringify(record);
		size += part.length + (parts.length ? 1 : 0);
		if (size > MAX_STORED_CHARS) break;
		parts.push(part);
	}
	while (parts.length) {
		try {
			storage.setItem(HISTORY_KEY, `[${parts.join(",")}]`);
			return records.slice(0, parts.length);
		} catch {
			parts.pop();
		}
	}
	return [];
}

/** Prepends a new run record and persists it. */
export function appendRunHistory(
	current: LocalRunRecord[],
	record: LocalRunRecord,
	storage?: HistoryWriter,
): LocalRunRecord[] {
	const deduped = current.filter((item) => item.id !== record.id);
	return saveRunHistory([record, ...deduped], storage);
}

/**
 * Removes only the specified entry, preserving the others even if quota shrinks.
 * @param current Current browser entries.
 * @param id Entry to delete.
 * @param storage Browser storage or a compatible writer.
 * @returns Remaining entries on success, or the unchanged list on failure.
 */
export function deleteRunHistory(
	current: LocalRunRecord[],
	id: string,
	storage: HistoryWriter | undefined = browserStorage(),
): LocalRunRecord[] {
	const remaining = current.filter((item) => item.id !== id);
	if (!storage || remaining.length === current.length) return current;
	try {
		if (remaining.length) storage.setItem(HISTORY_KEY, JSON.stringify(remaining));
		else storage.removeItem(HISTORY_KEY);
		return remaining;
	} catch {
		return current;
	}
}
