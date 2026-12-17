import { useSyncExternalStore } from "react";

const ignoreChanges = () => () => {};

export function useHydrated() {
	return useSyncExternalStore(
		ignoreChanges,
		() => true,
		() => false,
	);
}
