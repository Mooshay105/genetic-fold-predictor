import { randomUUID } from "node:crypto";
import type { HeartbeatPayload } from "../../utils/analytics";
import type { SavedConfig } from "./config";

/** Where the heartbeat goes: the site, which passes it on to its analytics. */
export const HEARTBEAT_URL = "https://protein-fold-predictor.malcolmjh.com/api/heartbeat";

/** How often a running server sends the heartbeat after the one at startup: once a day. */
export const HEARTBEAT_INTERVAL_MS = 24 * 60 * 60 * 1000;

/** Values of `FOLD_SERVER_TELEMETRY` that turn the heartbeat off. */
const OFF_VALUES = ["0", "false", "off", "no"];

/** The fetch shape the heartbeat needs, so tests can pass a stub. */
export type HeartbeatFetch = (url: string, init: { method: string; headers: Record<string, string>; redirect: "error"; body: string; signal: AbortSignal }) => Promise<Response>;

/**
 * Applies `--no-telemetry` or `--telemetry` to the saved config.
 * @param config The saved config.
 * @param off Whether `--no-telemetry` was given.
 * @param on Whether `--telemetry` was given.
 * @returns The config to save, or `null` when nothing changed.
 */
export function applyTelemetryFlags(config: SavedConfig, off: boolean, on: boolean): SavedConfig | null {
	if (off && config.telemetry !== false) return { ...config, telemetry: false };
	if (on && !off && config.telemetry === false) {
		const rest = { ...config };
		delete rest.telemetry;
		return rest;
	}
	return null;
}

/**
 * Decides whether this server sends the heartbeat.
 * @param config The saved config, after {@link applyTelemetryFlags}.
 * @param env The value of `FOLD_SERVER_TELEMETRY`.
 * @returns False when it was turned off by flag or environment.
 */
export function telemetryEnabled(config: SavedConfig, env: string | undefined): boolean {
	if (config.telemetry === false) return false;
	return !(env !== undefined && OFF_VALUES.includes(env.trim().toLowerCase()));
}

/**
 * Gives the config an install id if it has none.
 * @param config The saved config.
 * @param makeId Makes a new id; `crypto.randomUUID` unless a test passes one.
 * @returns The config to save, or `null` when it already had a valid id.
 */
export function withInstallId(config: SavedConfig, makeId: () => string = randomUUID): SavedConfig | null {
	if (typeof config.installId === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(config.installId)) return null;
	return { ...config, installId: makeId() };
}

/**
 * Sends one heartbeat. It never throws and gives up after five seconds.
 * @param payload What to send.
 * @param apiKey Dedicated Clerk user API key for the heartbeat endpoint.
 * @param fetcher The fetch function.
 * @param url Where to send it.
 * @returns Whether the site accepted it.
 */
export async function sendHeartbeat(payload: HeartbeatPayload, apiKey: string, fetcher: HeartbeatFetch = fetch, url = HEARTBEAT_URL): Promise<boolean> {
	try {
		const response = await fetcher(url, {
			method: "POST",
			redirect: "error",
			headers: { "Content-Type": "application/json", Authorization: "Bearer " + apiKey },
			body: JSON.stringify(payload),
			signal: AbortSignal.timeout(5000),
		});
		return response.ok;
	} catch {
		return false;
	}
}
