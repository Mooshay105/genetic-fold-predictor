import { expect, test } from "bun:test";
import {
	HISTORY_KEY,
	LocalRunRecord,
	deleteRunHistory,
	historyReadable,
	loadRunHistory,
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

test("loads and deletes run history records", () => {
	const storage = makeMemoryStorage();
	expect(loadRunHistory(storage)).toEqual([]);
	const records = [sampleRecord("r2", "GFP"), sampleRecord("r1", "Insulin")];
	storage.setItem(HISTORY_KEY, JSON.stringify(records));
	expect(loadRunHistory(storage).map((r) => r.name)).toEqual(["GFP", "Insulin"]);

	const afterDel = deleteRunHistory(records, "r2", storage);
	expect(afterDel.map((r) => r.id)).toEqual(["r1"]);
	expect(loadRunHistory(storage).map((r) => r.id)).toEqual(["r1"]);
	expect(deleteRunHistory(afterDel, "r1", storage)).toEqual([]);
	expect(storage.getItem(HISTORY_KEY)).toBeNull();
});

test("skips damaged entries without losing valid neighbors", () => {
	const good = sampleRecord("a", "First");
	const raw = JSON.stringify([null, { ...good, models: [null] }, { ...good, provenance: null },
		{ ...good, id: "b", summary: { ptm: "bad", iptm: null, meanPlddt: 77 } }, good]);
	expect(loadRunHistory({ getItem: () => raw })).toEqual([{ ...good, id: "b", summary: { meanPlddt: 77 } }, good]);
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
	storage.setItem(HISTORY_KEY, JSON.stringify([current, old]));
	const loaded = loadRunHistory(storage);
	expect(loaded.map((record) => record.id)).toEqual(["new", "old"]);
	expect(loaded[0].provenance.weightsSha256).toEqual({ "boltz2_conf.ckpt": "f00" });
	expect(loaded[1].provenance).not.toHaveProperty("serverVersion");
});
