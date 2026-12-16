"use client";

import { useCallback, useSyncExternalStore } from "react";
import { LOCAL_ONLY_KEY, migrateRenamedStorage } from "@/utils/storage-keys";

const listeners = new Set<() => void>();

let temporary: boolean | undefined;

function read(): boolean | "temporary-on" | "temporary-off" {
	if (temporary !== undefined) return temporary ? "temporary-on" : "temporary-off";
	migrateRenamedStorage();
	try {
		return localStorage.getItem(LOCAL_ONLY_KEY) === "1";
	} catch {
		return false;
	}
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	const onStorage = (event: StorageEvent) => {
		if (event.key === LOCAL_ONLY_KEY) temporary = undefined;
		if (event.key === LOCAL_ONLY_KEY || event.key === null) listener();
	};
	window.addEventListener("storage", onStorage);
	return () => {
		listeners.delete(listener);
		window.removeEventListener("storage", onStorage);
	};
}

export function useLocalOnly() {
	const localOnly = useSyncExternalStore(subscribe, read, () => false);
	const setLocalOnly = useCallback((value: boolean) => {
		try {
			if (value) localStorage.setItem(LOCAL_ONLY_KEY, "1");
			else localStorage.removeItem(LOCAL_ONLY_KEY);
			temporary = undefined;
		} catch {
			temporary = value;
		}
		for (const listener of listeners) listener();
	}, []);
	return [localOnly === true || localOnly === "temporary-on", setLocalOnly, typeof localOnly === "string"] as const;
}
