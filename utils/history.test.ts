import { expect, test } from "bun:test";
import {
	HISTORY_KEY,
	LocalRunRecord,
	appendRunHistory,
	deleteRunHistory,
	historyReadable,
	loadRunHistory,
	saveRunHistory,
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

function sampleRecord(id: string, name: string): LocalRunRecord {
	return {
		id,
		name,
		chains: 1,
		residues: 20,
		models: [{ index: 0, text: "data_test", format: "cif" }],
		provenance: {
			model: "boltz2",
			backend: "fold-server",
			timestamp: "2026-01-01T00:00:00Z",
			msaMode: "single",
		},
	};
}

test("persists, appends, loads, and deletes run history records", () => {
	const storage = makeMemoryStorage();
	expect(loadRunHistory(storage)).toEqual([]);
	const after1 = appendRunHistory([], sampleRecord("r1", "Insulin"), storage);
	const after2 = appendRunHistory(after1, sampleRecord("r2", "GFP"), storage);
	expect(after2.map((r) => r.id)).toEqual(["r2", "r1"]);
	expect(loadRunHistory(storage).map((r) => r.name)).toEqual(["GFP", "Insulin"]);

	const afterDel = deleteRunHistory(after2, "r2", storage);
	expect(afterDel.map((r) => r.id)).toEqual(["r1"]);
	expect(loadRunHistory(storage).map((r) => r.id)).toEqual(["r1"]);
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

test("an oversized run or a failed write leaves previous history intact", () => {
	const storage = makeMemoryStorage();
	const current = appendRunHistory([], sampleRecord("a", "First"), storage);
	const large = sampleRecord("b", "Second");
	large.models[0].text = "x".repeat(3_500_000);
	expect(appendRunHistory(current, large, storage)).toEqual([]);
	expect(loadRunHistory(storage)).toEqual(current);
	storage.setItem = () => { throw new Error("Quota exceeded"); };
	expect(appendRunHistory(current, sampleRecord("c", "Third"), storage)).toEqual([]);
	expect(loadRunHistory(storage)).toEqual(current);
});

test("skips damaged entries without losing valid neighbors", () => {
	const good = sampleRecord("a", "First");
	const raw = JSON.stringify([null, { ...good, models: [null] }, { ...good, provenance: null },
		{ ...good, id: "b", summary: { ptm: "bad", iptm: null, meanPlddt: 77 } }, good]);
	expect(loadRunHistory({ getItem: () => raw })).toEqual([{ ...good, id: "b", summary: { meanPlddt: 77 } }, good]);
});

test("keeps the newest entries that fit a smaller browser quota", () => {
	const storage = makeMemoryStorage();
	const write = storage.setItem;
	const records = ["a", "b", "c"].map((id) => sampleRecord(id, id));
	storage.setItem = (key, value) => {
		if (JSON.parse(value).length > 2) throw new Error("Quota exceeded");
		write(key, value);
	};
	expect(appendRunHistory(records.slice(1), records[0], storage)).toEqual(records.slice(0, 2));
	expect(loadRunHistory(storage)).toEqual(records.slice(0, 2));
});

test("deleting a record never trims other records to meet a smaller quota", () => {
	const storage = makeMemoryStorage();
	const current = ["a", "b", "c"].map((id) => sampleRecord(id, id));
	const original = JSON.stringify(current);
	const write = storage.setItem;
	write(HISTORY_KEY, original);
	storage.setItem = (key, value) => {
		if (JSON.parse(value).length > 1) throw new Error("Quota exceeded");
		write(key, value);
	};
	expect(deleteRunHistory(current, "b", storage)).toEqual(current);
	expect(loadRunHistory(storage)).toEqual(current);
	storage.removeItem = () => { throw new Error("Read only"); };
	expect(deleteRunHistory([current[0]], "a", storage)).toEqual([current[0]]);
});

test("historyReadable tells a blocked or missing store from a readable one", () => {
	expect(historyReadable(makeMemoryStorage())).toBe(true);
	const damaged = makeMemoryStorage();
	damaged.setItem(HISTORY_KEY, "{not json");
	expect(historyReadable(damaged)).toBe(false);
	expect(loadRunHistory(damaged)).toEqual([]);
	damaged.setItem(HISTORY_KEY, "{}");
	expect(historyReadable(damaged)).toBe(false);
	damaged.setItem(HISTORY_KEY, "");
	expect(historyReadable(damaged)).toBe(false);
	expect(historyReadable(undefined)).toBe(false);
	expect(historyReadable({ getItem: () => { throw new Error("SecurityError"); } })).toBe(false);
	const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
	Object.defineProperty(globalThis, "localStorage", { configurable: true, get: () => { throw new Error("blocked"); } });
	try {
		expect(historyReadable()).toBe(false);
		expect(loadRunHistory()).toEqual([]);
	} finally {
		if (original) Object.defineProperty(globalThis, "localStorage", original);
		else delete (globalThis as { localStorage?: Storage }).localStorage;
	}
});

test("saveRunHistory clears on an empty list and reports no storage or a failed clear as empty", () => {
	const storage = makeMemoryStorage();
	storage.setItem(HISTORY_KEY, "[]");
	expect(saveRunHistory([], storage)).toEqual([]);
	expect(storage.getItem(HISTORY_KEY)).toBeNull();
	const failing = { setItem: () => {}, removeItem: () => { throw new Error("blocked"); } };
	expect(saveRunHistory([], failing)).toEqual([]);
	expect(saveRunHistory([], undefined)).toEqual([]);
});

test("loads saved runs with and without the newer provenance fields", () => {
	const storage = makeMemoryStorage();
	const old = sampleRecord("old", "Old");
	const current = sampleRecord("new", "New");
	current.provenance = {
		...current.provenance,
		backend: "fold-server",
		serverVersion: "0.9.0",
		enginePackage: "boltz==2.2.1",
		modelRevision: "boltz-community/boltz-2@abc",
		weightsSha256: { "boltz2_conf.ckpt": "f00" },
	};
	appendRunHistory(appendRunHistory([], old, storage), current, storage);
	const loaded = loadRunHistory(storage);
	expect(loaded.map((record) => record.id)).toEqual(["new", "old"]);
	expect(loaded[0].provenance.weightsSha256).toEqual({ "boltz2_conf.ckpt": "f00" });
	expect(loaded[1].provenance).not.toHaveProperty("serverVersion");
});
