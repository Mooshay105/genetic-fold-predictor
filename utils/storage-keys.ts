/** localStorage key for saved cloud runs. */
export const HISTORY_KEY = "pfp-run-history-v1";

/** localStorage key for the local-only mode switch. */
export const LOCAL_ONLY_KEY = "pfp-local-only-mode";

/** Keys used before the rename to Protein Fold Predictor, each paired with the key that replaces it. */
export const RENAMED_STORAGE_KEYS: readonly (readonly [oldKey: string, newKey: string])[] = [
	["gfp-run-history-v1", HISTORY_KEY],
	["gfp-local-only-mode", LOCAL_ONLY_KEY],
];

/** The storage calls a key migration needs. */
type MigrationStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Moves a value from an old key to a new one and deletes the old key. A value
 * already under the new key wins. The old key is removed before the new one is
 * written, so a large value fits within the browser's quota, and it is put back
 * when the write fails.
 * @param storage Browser storage or a compatible store.
 * @param oldKey The key used before the rename.
 * @param newKey The key that replaces it.
 * @returns True when the old key is gone afterwards.
 */
export function migrateStorageKey(storage: MigrationStorage, oldKey: string, newKey: string): boolean {
	try {
		const old = storage.getItem(oldKey);
		if (old === null) return true;
		storage.removeItem(oldKey);
		if (storage.getItem(newKey) !== null) return true;
		try {
			storage.setItem(newKey, old);
			return true;
		} catch {
			storage.setItem(oldKey, old);
			return false;
		}
	} catch {
		return false;
	}
}

/**
 * Moves every key in `RENAMED_STORAGE_KEYS` to its new name. Safe to call on
 * every read: once moved, each check is one `getItem`.
 * @param storage Browser storage, or undefined when it is missing or blocked.
 * @returns True when no old key is left.
 */
export function migrateRenamedStorage(storage: MigrationStorage | undefined = browserStorage()): boolean {
	if (!storage) return false;
	let done = true;
	for (const [oldKey, newKey] of RENAMED_STORAGE_KEYS) done = migrateStorageKey(storage, oldKey, newKey) && done;
	return done;
}

/**
 * Returns the browser's local storage when the page may use it.
 * @returns `localStorage`, or undefined when storage is missing or blocked.
 */
function browserStorage(): Storage | undefined {
	try {
		return globalThis.localStorage;
	} catch {
		return undefined;
	}
}
