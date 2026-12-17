import type { ServerConnection } from "./fold-server-api";

/** `localStorage` key holding the user's fold-server choice (never a personal token). */
export const SERVER_SELECTION_KEY = "fold-server";

/** A fold-server choice: an organization server, an explicit disconnect, or a personal connection held in memory for one Clerk user. */
type Saved = { serverId: string } | { disconnected: true } | { connection: ServerConnection; userId: string };
/** The parts of `Storage` the selection uses. */
type SelectionStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/**
 * Keeps the fold-server choice. Organization choices and disconnects are saved in storage; a
 * personal connection link stays in memory only and is saved as a disconnect, so its token
 * never reaches storage. A stored value in any other shape, such as an old saved token, is
 * replaced with a disconnect when read.
 * @param storage Returns the storage to use; calls that throw are ignored.
 * @returns `read` for the current choice, `write` to change it, and `invalidate` to reread storage next time.
 */
export function serverSelection(storage: () => SelectionStorage) {
	let current: Saved | null = null;
	let loaded = false;
	const write = (next: Saved | null) => {
		current = next;
		loaded = true;
		try {
			if (!next) storage().removeItem(SERVER_SELECTION_KEY);
			else {
				const safe = "serverId" in next ? { serverId: next.serverId } : { disconnected: true };
				storage().setItem(SERVER_SELECTION_KEY, JSON.stringify(safe));
			}
		} catch {}
	};
	const read = (): Saved | null => {
		if (loaded) return current;
		loaded = true;
		try {
			const raw = storage().getItem(SERVER_SELECTION_KEY);
			if (!raw) return null;
			const saved = JSON.parse(raw);
			if (saved && typeof saved.serverId === "string" && Object.keys(saved).length === 1) current = { serverId: saved.serverId };
			else if (saved?.disconnected === true && Object.keys(saved).length === 1) current = { disconnected: true };
			else write({ disconnected: true });
		} catch {
			write({ disconnected: true });
		}
		return current;
	};
	const invalidate = () => {
		current = null;
		loaded = false;
	};
	return { read, write, invalidate };
}
