import { randomBytes, timingSafeEqual } from "node:crypto";
import { accessSync, constants, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, join } from "node:path";
import { TicketClaims, verifyTicket } from "../../utils/server-ticket";
import { type Channel, parseChannel } from "./update";

/** Settings saved in `config.json` in the data directory. */
export type SavedConfig = {
	/** Primary admin access token clients must send. */
	token: string;
	/** Optional per-user access tokens for shared lab servers (`username -> token`). */
	users?: Record<string, string>;
	/** The https URL a tunnel gives the server, remembered from the last `--public-url`. */
	publicUrl?: string;
	/** Update channel chosen with `--channel`; without one, the channel of the running version. */
	channel?: Channel;
	/** Display name set with `fold-server name`, put in the printed link so the site can fill it in. */
	name?: string;
	/** Random UUID the heartbeat is sent under, made on the first start with the heartbeat on. */
	installId?: string;
	/** `false` after `--no-telemetry`, until `--telemetry` turns the heartbeat back on. */
	telemetry?: boolean;
	/** `false` after an admin turned off the screening refusal log in Settings > Fold servers. */
	auditLog?: boolean;
};

/** Authentication result for a bearer token. */
export type TokenIdentity =
	| {
			ok: true;
			/** `admin` can manage the server; `user` can only use it. */
			role: "admin" | "user";
			/** Who is calling: `admin` for the admin token, otherwise the user's name. */
			user: string;
			/** Owner ID recorded on jobs this caller adds, absent for the bare admin token. */
			owner?: string;
			ticket?: TicketClaims;
	  }
	| { ok: false };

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

function sameSecret(a: string, b: string): boolean {
	const bufA = Buffer.from(a);
	const bufB = Buffer.from(b);
	return bufA.length === bufB.length && timingSafeEqual(bufA, bufB);
}

/**
 * Authenticates a bearer token against the primary admin token, any configured per-user tokens,
 * and tickets the site signs with the admin token for organization members, using constant-time comparisons.
 * @param given The bearer token.
 * @param adminToken The server's admin token.
 * @param users Per-user tokens (`username -> token`).
 * @param now The current time in milliseconds, for ticket expiry.
 * @returns Who the token belongs to, or `{ ok: false }`.
 */
export function resolveToken(given: string, adminToken: string, users?: Record<string, string>, now = Date.now()): TokenIdentity {
	if (given === "") return { ok: false };
	if (sameSecret(given, adminToken)) return { ok: true, role: "admin", user: "admin" };
	const ticket = verifyTicket(adminToken, given, now);
	if (ticket) return { ok: true, role: ticket.role, user: ticket.name, owner: ticket.sub, ticket };
	if (users) {
		for (const [name, userToken] of Object.entries(users)) {
			if (typeof userToken === "string" && userToken.length >= 16 && sameSecret(given, userToken)) {
				return { ok: true, role: "user", user: name, owner: name };
			}
		}
	}
	return { ok: false };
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
	const channel = parseChannel(saved.channel);
	if (!rotate && typeof saved.token === "string" && saved.token.length >= 16) {
		const kept = { ...saved } as SavedConfig;
		if (channel) kept.channel = channel;
		else delete kept.channel;
		return kept;
	}
	const config: SavedConfig = {
		token: newToken(),
		...(saved.users && typeof saved.users === "object" && !Array.isArray(saved.users) ? { users: saved.users } : {}),
		...(typeof saved.publicUrl === "string" ? { publicUrl: saved.publicUrl } : {}),
		...(channel ? { channel } : {}),
		...(typeof saved.name === "string" ? { name: saved.name } : {}),
		...(typeof saved.installId === "string" ? { installId: saved.installId } : {}),
		...(saved.telemetry === false ? { telemetry: false } : {}),
		...(saved.auditLog === false ? { auditLog: false } : {}),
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

/**
 * Validates the administrator's MSA destination without exposing it in errors.
 * @param enabled Whether the administrator enabled server MSA.
 * @param url Explicit HTTP(S) endpoint.
 * @returns The configured URL, or undefined when server MSA is off.
 */
export function configuredMsaUrl(enabled: boolean, url?: string): string | undefined {
	if (!enabled) return undefined;
	if (!url || !/^https?:\/\//i.test(url) || /\s/.test(url) || !URL.canParse(url)) {
		throw new Error("--msa-server requires an explicit HTTP(S) --msa-server-url.");
	}
	return url;
}
