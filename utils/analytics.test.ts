import { expect, test } from "bun:test";
import {
	CONSENT_COOKIE,
	HEARTBEAT_EVENT,
	HeartbeatPayload,
	POSTHOG_CAPTURE_URL,
	consentCookie,
	forwardHeartbeat,
	heartbeatEvent,
	parseConsent,
	resolveConsent,
	parseHeartbeat,
} from "./analytics";

const heartbeat: HeartbeatPayload = {
	installId: "0f8fad5b-d9cb-469f-a165-70867728950e",
	version: "0.3.4",
	channel: "stable",
	emergencyUpdates: false,
};

test("parseConsent accepts only granted or denied", () => {
	expect(parseConsent("granted")).toBe("granted");
	expect(parseConsent("denied")).toBe("denied");
	expect(parseConsent("yes")).toBeNull();
	expect(parseConsent(undefined)).toBeNull();
	expect(parseConsent(true)).toBeNull();
});

test("consentCookie stores the answer for a year on the whole site", () => {
	expect(consentCookie("granted")).toBe(`${CONSENT_COOKIE}=granted; path=/; max-age=31536000; samesite=lax`);
	expect(consentCookie("denied")).toStartWith(`${CONSENT_COOKIE}=denied;`);
});

test("parseHeartbeat accepts a well-formed heartbeat, including betas and old nightly servers", () => {
	expect(parseHeartbeat(heartbeat)).toEqual(heartbeat);
	const beta = { ...heartbeat, version: "1.0.1-beta.10", channel: "beta", emergencyUpdates: true };
	expect(parseHeartbeat(beta)).toEqual(beta as HeartbeatPayload);
	const nightly = { ...heartbeat, version: "0.3.4-n2", channel: "nightly", emergencyUpdates: true };
	expect(parseHeartbeat(nightly)).toEqual(nightly as HeartbeatPayload);
});

test("parseHeartbeat rejects anything malformed or with extra fields", () => {
	expect(parseHeartbeat(null)).toBeNull();
	expect(parseHeartbeat("hi")).toBeNull();
	expect(parseHeartbeat([heartbeat])).toBeNull();
	expect(parseHeartbeat({ ...heartbeat, hostname: "lab-pc" })).toBeNull();
	const missing: Partial<HeartbeatPayload> = { ...heartbeat };
	delete missing.emergencyUpdates;
	expect(parseHeartbeat(missing)).toBeNull();
	expect(parseHeartbeat({ ...heartbeat, installId: "not-a-uuid" })).toBeNull();
	expect(parseHeartbeat({ ...heartbeat, installId: heartbeat.installId.toUpperCase() })).toBeNull();
	expect(parseHeartbeat({ ...heartbeat, version: "latest" })).toBeNull();
	expect(parseHeartbeat({ ...heartbeat, version: 3 })).toBeNull();
	expect(parseHeartbeat({ ...heartbeat, channel: "weekly" })).toBeNull();
	expect(parseHeartbeat({ ...heartbeat, emergencyUpdates: "false" })).toBeNull();
});

test("heartbeatEvent keys the event by install id without a person profile", () => {
	expect(heartbeatEvent(heartbeat, "phc_test")).toEqual({
		api_key: "phc_test",
		event: HEARTBEAT_EVENT,
		distinct_id: heartbeat.installId,
		properties: { version: "0.3.4", channel: "stable", emergency_updates: false, $process_person_profile: false },
	});
});

test("forwardHeartbeat posts the event to PostHog and reports whether it was accepted", async () => {
	const calls: { url: string; init?: RequestInit }[] = [];
	const ok = (async (url: string, init?: RequestInit) => {
		calls.push({ url, init });
		return new Response("{}", { status: 200 });
	}) as unknown as typeof fetch;
	expect(await forwardHeartbeat(heartbeat, "phc_test", ok)).toBe(true);
	expect(calls[0].url).toBe(POSTHOG_CAPTURE_URL);
	expect(calls[0].init?.method).toBe("POST");
	expect(JSON.parse(String(calls[0].init?.body))).toEqual(heartbeatEvent(heartbeat, "phc_test"));

	const refused = (async () => new Response("no", { status: 400 })) as unknown as typeof fetch;
	expect(await forwardHeartbeat(heartbeat, "phc_test", refused)).toBe(false);

	const broken = (async () => {
		throw new Error("offline");
	}) as unknown as typeof fetch;
	expect(await forwardHeartbeat(heartbeat, "phc_test", broken)).toBe(false);
});

test("analytics opt-in stays with the visitor who made the choice", () => {
	const choice = { owner: "A", value: "granted" } as const;
	expect(resolveConsent("A", null, null, choice)).toBe("granted");
	expect(resolveConsent("B", null, "granted", choice)).toBeNull();
	expect(resolveConsent("B", "denied", "granted", choice)).toBe("denied");
	expect(resolveConsent("B", null, "denied", null)).toBe("denied");
	expect(resolveConsent("B", "granted", null, { owner: "B", value: "denied" })).toBe("denied");
	expect(resolveConsent(null, null, null, choice)).toBeNull();
	expect(resolveConsent(null, null, "granted", null)).toBe("granted");
});
