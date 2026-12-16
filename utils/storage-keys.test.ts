import { afterEach, expect, test } from "bun:test";
import { HISTORY_KEY, LOCAL_ONLY_KEY, RENAMED_STORAGE_KEYS, migrateRenamedStorage, migrateStorageKey } from "./storage-keys";

function memoryStorage(limit = Infinity) {
	const map = new Map<string, string>();
	const used = () => [...map.values()].reduce((sum, value) => sum + value.length, 0);
	return {
		map,
		getItem: (k: string) => map.get(k) ?? null,
		removeItem: (k: string) => {
			map.delete(k);
		},
		setItem: (k: string, v: string) => {
			if (used() - (map.get(k)?.length ?? 0) + v.length > limit) throw new Error("QuotaExceededError");
			map.set(k, v);
		},
	};
}

const realStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

afterEach(() => {
	if (realStorage) Object.defineProperty(globalThis, "localStorage", realStorage);
	else delete (globalThis as { localStorage?: unknown }).localStorage;
});

test("renames the old Genetic Fold Predictor keys to the new ones", () => {
	expect(RENAMED_STORAGE_KEYS).toEqual([
		["gfp-run-history-v1", "pfp-run-history-v1"],
		["gfp-local-only-mode", "pfp-local-only-mode"],
	]);
	expect(HISTORY_KEY).toBe("pfp-run-history-v1");
	expect(LOCAL_ONLY_KEY).toBe("pfp-local-only-mode");
});

test("moves saved runs and local-only mode to the new keys and deletes the old ones", () => {
	const storage = memoryStorage();
	storage.setItem("gfp-run-history-v1", "[{\"id\":\"r1\"}]");
	storage.setItem("gfp-local-only-mode", "1");
	expect(migrateRenamedStorage(storage)).toBe(true);
	expect(Object.fromEntries(storage.map)).toEqual({ [HISTORY_KEY]: "[{\"id\":\"r1\"}]", [LOCAL_ONLY_KEY]: "1" });
	expect(migrateRenamedStorage(storage)).toBe(true);
	expect(Object.fromEntries(storage.map)).toEqual({ [HISTORY_KEY]: "[{\"id\":\"r1\"}]", [LOCAL_ONLY_KEY]: "1" });
});

test("keeps a value already under the new key and still drops the old one", () => {
	const storage = memoryStorage();
	storage.setItem("old", "stale");
	storage.setItem("new", "fresh");
	expect(migrateStorageKey(storage, "old", "new")).toBe(true);
	expect(Object.fromEntries(storage.map)).toEqual({ new: "fresh" });
});

test("does nothing when there is no old value", () => {
	const storage = memoryStorage();
	expect(migrateStorageKey(storage, "old", "new")).toBe(true);
	expect(storage.map.size).toBe(0);
});

test("moves a value that only fits once the old copy is gone", () => {
	const storage = memoryStorage(10);
	storage.setItem("old", "x".repeat(8));
	expect(migrateStorageKey(storage, "old", "new")).toBe(true);
	expect(Object.fromEntries(storage.map)).toEqual({ new: "x".repeat(8) });
});

test("puts the old value back when the new key cannot be written", () => {
	const storage = memoryStorage();
	storage.setItem("old", "keep me");
	storage.setItem = (k: string, v: string) => {
		if (k === "new") throw new Error("QuotaExceededError");
		storage.map.set(k, v);
	};
	expect(migrateStorageKey(storage, "old", "new")).toBe(false);
	expect(Object.fromEntries(storage.map)).toEqual({ old: "keep me" });
});

test("reports failure when storage throws or is missing", () => {
	const broken = {
		getItem: () => {
			throw new Error("SecurityError");
		},
		removeItem: () => {},
		setItem: () => {},
	};
	expect(migrateStorageKey(broken, "old", "new")).toBe(false);
	expect(migrateRenamedStorage(broken)).toBe(false);
	Object.defineProperty(globalThis, "localStorage", {
		configurable: true,
		get() {
			throw new Error("SecurityError");
		},
	});
	expect(migrateRenamedStorage()).toBe(false);
});

test("uses the browser's localStorage by default", () => {
	const storage = memoryStorage();
	storage.setItem("gfp-local-only-mode", "1");
	Object.defineProperty(globalThis, "localStorage", { configurable: true, value: storage });
	expect(migrateRenamedStorage()).toBe(true);
	expect(storage.getItem(LOCAL_ONLY_KEY)).toBe("1");
	expect(storage.getItem("gfp-local-only-mode")).toBeNull();
});
