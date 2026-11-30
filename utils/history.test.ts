import { beforeEach, expect, test } from "bun:test";
import {
	LocalRunRecord,
	appendRunHistory,
	deleteRunHistory,
	loadRunHistory,
	summarizeConfidence,
} from "./history";

function makeMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear: () => map.clear(),
		getItem: (k: string) => map.get(k) ?? null,
		key: (i: number) => [...map.keys()][i] ?? null,
		removeItem: (k: string) => {
			map.delete(k);
		},
		setItem: (k: string, v: string) => {
			map.set(k, v);
		},
	};
}

beforeEach(() => {
	(globalThis as unknown as { localStorage: Storage }).localStorage = makeMemoryStorage();
});

function sampleRecord(id: string, name: string): LocalRunRecord {
	return {
		id,
		name,
		chains: 1,
		residues: 20,
		models: [{ index: 0, text: "data_test", format: "cif" }],
		provenance: {
			model: "boltz2",
			backend: "nvidia-cloud",
			timestamp: "2026-01-01T00:00:00Z",
			msaMode: "single",
		},
	};
}

test("persists, appends, loads, and deletes run history records", () => {
	expect(loadRunHistory()).toEqual([]);
	const after1 = appendRunHistory([], sampleRecord("r1", "Insulin"));
	const after2 = appendRunHistory(after1, sampleRecord("r2", "GFP"));
	expect(after2.map((r) => r.id)).toEqual(["r2", "r1"]);
	expect(loadRunHistory().map((r) => r.name)).toEqual(["GFP", "Insulin"]);

	const afterDel = deleteRunHistory(after2, "r2");
	expect(afterDel.map((r) => r.id)).toEqual(["r1"]);
	expect(loadRunHistory().map((r) => r.id)).toEqual(["r1"]);
});

test("summarizeConfidence extracts scalar summary fields cleanly", () => {
	expect(summarizeConfidence(undefined)).toBeUndefined();
	expect(
		summarizeConfidence({
			complexPlddt: 88.2,
			ptm: 0.91,
			iptm: 0.84,
			ligandIptm: 0.8,
			confidenceScore: 0.89,
			affinity: { predValue: -1.5, probabilityBinary: 0.92 },
		}),
	).toEqual({
		meanPlddt: 88.2,
		ptm: 0.91,
		iptm: 0.84,
		confidenceScore: 0.89,
	});
});
