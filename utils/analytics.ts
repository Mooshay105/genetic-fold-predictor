/** PostHog's US cloud host, which receives the site's events and the fold-server heartbeats. */
export const POSTHOG_HOST = "https://us.i.posthog.com";

/** PostHog's documented single-event capture endpoint. */
export const POSTHOG_CAPTURE_URL = `${POSTHOG_HOST}/i/v0/e/`;

/** Name of the cookie that remembers whether a visitor accepted or declined analytics. */
export const CONSENT_COOKIE = "analytics_consent";

/** How long the consent choice is remembered, in seconds: a year. */
export const CONSENT_MAX_AGE = 31536000;

/** Event name fold-server heartbeats are recorded under in PostHog. */
export const HEARTBEAT_EVENT = "fold_server_heartbeat";

/** A visitor's answer to the analytics banner. */
export type Consent = "granted" | "denied";

/** What a fold-server sends once at startup and once a day, unless started with `--no-telemetry`. */
export type HeartbeatPayload = {
	/** Random UUID made on first start and kept in the server's `config.json`; says nothing about the machine. */
	installId: string;
	/** fold-server version. */
	version: string;
	/** Update channel the server follows; servers before the rename send `nightly` for `beta`. */
	channel: "stable" | "beta" | "nightly";
	/** Whether the server installs emergency releases by itself (false with `--no-emergency-updates`). */
	emergencyUpdates: boolean;
};

/** Body of a PostHog single-event capture request. */
export type CaptureBody = {
	/** Project API key. */
	api_key: string;
	/** Event name. */
	event: string;
	/** Who the event belongs to. */
	distinct_id: string;
	/** Event properties. */
	properties: Record<string, unknown>;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]{1,32})?$/;
const HEARTBEAT_KEYS = ["installId", "version", "channel", "emergencyUpdates"];

/**
 * Narrows a cookie or metadata value to a consent answer.
 * @param value The stored value.
 * @returns `"granted"` or `"denied"`, or `null` when the visitor has not answered.
 */
export function parseConsent(value: unknown): Consent | null {
	return value === "granted" || value === "denied" ? value : null;
}

/**
 * Resolves analytics permission for the active visitor.
 * @param userId Current account, or null for a guest.
 * @param saved Current account's saved answer.
 * @param browser Answer remembered in this browser.
 * @param choice Most recent in-page answer and its owner.
 * @returns The effective permission, or null when a new answer is needed.
 */
export function resolveConsent(
	userId: string | null,
	saved: Consent | null,
	browser: Consent | null,
	choice: { owner: string | null; value: Consent } | null,
): Consent | null {
	if (choice?.owner === userId) return choice.value;
	if (userId) return saved ?? (browser === "denied" ? "denied" : null);
	return browser;
}

/**
 * Builds the `Set-Cookie`-style string that stores a consent answer in the browser.
 * @param consent The visitor's answer.
 * @returns A value to assign to `document.cookie`.
 */
export function consentCookie(consent: Consent): string {
	return `${CONSENT_COOKIE}=${consent}; path=/; max-age=${CONSENT_MAX_AGE}; samesite=lax`;
}

/**
 * Checks an untrusted heartbeat body, accepting only the exact fields fold-server sends.
 * @param body The parsed JSON body of a heartbeat request.
 * @returns The heartbeat, or `null` when anything is missing, malformed or extra.
 */
export function parseHeartbeat(body: unknown): HeartbeatPayload | null {
	if (!body || typeof body !== "object" || Array.isArray(body)) return null;
	const record = body as Record<string, unknown>;
	const keys = Object.keys(record);
	if (keys.length !== HEARTBEAT_KEYS.length || !keys.every((key) => HEARTBEAT_KEYS.includes(key))) return null;
	const { installId, version, channel, emergencyUpdates } = record;
	if (typeof installId !== "string" || !UUID.test(installId)) return null;
	if (typeof version !== "string" || !VERSION.test(version)) return null;
	if (channel !== "stable" && channel !== "beta" && channel !== "nightly") return null;
	if (typeof emergencyUpdates !== "boolean") return null;
	return { installId, version, channel, emergencyUpdates };
}

/**
 * Turns a heartbeat into a PostHog capture body that does not create a person profile.
 * @param heartbeat A checked heartbeat.
 * @param apiKey The PostHog project API key.
 * @returns The body to POST to {@link POSTHOG_CAPTURE_URL}.
 */
export function heartbeatEvent(heartbeat: HeartbeatPayload, apiKey: string): CaptureBody {
	return {
		api_key: apiKey,
		event: HEARTBEAT_EVENT,
		distinct_id: heartbeat.installId,
		properties: {
			version: heartbeat.version,
			channel: heartbeat.channel,
			emergency_updates: heartbeat.emergencyUpdates,
			$process_person_profile: false,
		},
	};
}

/**
 * Forwards a heartbeat to PostHog.
 * @param heartbeat A checked heartbeat.
 * @param apiKey The PostHog project API key.
 * @param fetcher The fetch function, replaced in tests.
 * @returns Whether PostHog accepted it.
 */
export async function forwardHeartbeat(heartbeat: HeartbeatPayload, apiKey: string, fetcher: typeof fetch = fetch): Promise<boolean> {
	try {
		const response = await fetcher(POSTHOG_CAPTURE_URL, {
			method: "POST",
			headers: { "Content-Type": "application/json" },
			body: JSON.stringify(heartbeatEvent(heartbeat, apiKey)),
			signal: AbortSignal.timeout(5000),
		});
		return response.ok;
	} catch {
		return false;
	}
}
