import { randomBytes } from "node:crypto";
import { accessSync, constants, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import type { Channel } from "./update";

/** Settings saved in `config.json` in the data directory. */
export type SavedConfig = {
	/** Access token clients must send. */
	token: string;
	/** The https URL a tunnel gives the server, remembered from the last `--public-url`. */
	publicUrl?: string;
	/** Update channel chosen with `--channel`; without one, the channel of the running version. */
	channel?: Channel;
};

/**
 * Picks the folder that holds jobs, results and the token.
 * @param override A folder given with `--data-dir`.
 * @returns `override`, or `$XDG_DATA_HOME/fold-server`, or `~/.local/share/fold-server`.
 */
export function dataDir(override?: string): string {
	if (override) return override;
	const base = process.env.XDG_DATA_HOME || join(homedir(), ".local", "share");
	return join(base, "fold-server");
}

/**
 * Makes a new random access token.
 * @returns A URL-safe token.
 */
export function newToken(): string {
	return randomBytes(24).toString("base64url");
}

/**
 * Reads `config.json`, creating it with a fresh token when missing or when
 * `rotate` is set. The file is readable only by the current user.
 * @param dir The data directory.
 * @param rotate Whether to replace the token.
 * @returns The saved config.
 */
export function loadConfig(dir: string, rotate = false): SavedConfig {
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	const file = join(dir, "config.json");
	let saved: Partial<SavedConfig> = {};
	try {
		saved = JSON.parse(readFileSync(file, "utf8")) ?? {};
	} catch {}
	if (!rotate && typeof saved.token === "string" && saved.token.length >= 16) return saved as SavedConfig;
	const config: SavedConfig = {
		token: newToken(),
		...(typeof saved.publicUrl === "string" ? { publicUrl: saved.publicUrl } : {}),
		...(saved.channel === "stable" || saved.channel === "nightly" ? { channel: saved.channel } : {}),
	};
	saveConfig(dir, config);
	return config;
}

/**
 * Writes `config.json`, readable only by the current user.
 * @param dir The data directory.
 * @param config The config to save.
 */
export function saveConfig(dir: string, config: SavedConfig) {
	writeFileSync(join(dir, "config.json"), JSON.stringify(config, null, "\t"), { mode: 0o600 });
}

/**
 * Looks for an executable on `PATH`, or checks a path directly.
 * @param command A command name or path.
 * @returns True when it can be run.
 */
export function canRun(command: string): boolean {
	const candidates = command.includes("/")
		? [command]
		: (process.env.PATH ?? "").split(delimiter).filter(Boolean).map((dir) => join(dir, command));
	return candidates.some((path) => {
		try {
			accessSync(path, constants.X_OK);
			return true;
		} catch {
			return false;
		}
	});
}
