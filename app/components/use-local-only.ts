"use client";

import { useCallback, useSyncExternalStore } from "react";

const LOCAL_ONLY_KEY = "gfp-local-only-mode";
const listeners = new Set<() => void>();

function read(): boolean {
	try {
		return localStorage.getItem(LOCAL_ONLY_KEY) === "1";
	} catch {
		return false;
	}
}

function subscribe(listener: () => void) {
	listeners.add(listener);
	const onStorage = (event: StorageEvent) => {
		if (event.key === LOCAL_ONLY_KEY) listener();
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
		} catch {}
		for (const listener of listeners) listener();
	}, []);
	return [localOnly, setLocalOnly] as const;
}
