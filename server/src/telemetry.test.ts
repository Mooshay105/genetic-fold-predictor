import { expect, test } from "bun:test";
import type { HeartbeatPayload } from "../../utils/analytics";
import type { SavedConfig } from "./config";
import { HEARTBEAT_URL, HeartbeatFetch, applyTelemetryFlags, sendHeartbeat, telemetryEnabled, withInstallId } from "./telemetry";

const config: SavedConfig = { token: "t".repeat(32) };
const installId = "0f8fad5b-d9cb-469f-a165-70867728950e";
const payload: HeartbeatPayload = { installId, version: "0.3.4", channel: "stable", emergencyUpdates: true };

test("sends heartbeats to the renamed site", () => {
	expect(HEARTBEAT_URL).toBe("https://protein-fold-predictor.malcolmjh.com/api/heartbeat");
});

test("applyTelemetryFlags remembers --no-telemetry and clears it with --telemetry", () => {
	expect(applyTelemetryFlags(config, false, false)).toBeNull();
	const off = applyTelemetryFlags(config, true, false);
	expect(off).toEqual({ ...config, telemetry: false });
	expect(applyTelemetryFlags(off!, true, false)).toBeNull();
	expect(applyTelemetryFlags(off!, false, true)).toEqual(config);
	expect(applyTelemetryFlags(config, false, true)).toBeNull();
	expect(applyTelemetryFlags(config, true, true)).toEqual({ ...config, telemetry: false });
});

test("telemetryEnabled is on unless the config or FOLD_SERVER_TELEMETRY turns it off", () => {
	expect(telemetryEnabled(config, undefined)).toBe(true);
	expect(telemetryEnabled(config, "1")).toBe(true);
	expect(telemetryEnabled({ ...config, telemetry: false }, undefined)).toBe(false);
	for (const value of ["0", "false", " OFF ", "no"]) expect(telemetryEnabled(config, value)).toBe(false);
});

test("withInstallId adds an id once and keeps a valid one", () => {
	const added = withInstallId(config, () => installId);
	expect(added).toEqual({ ...config, installId });
	expect(withInstallId(added!)).toBeNull();
	expect(withInstallId({ ...config, installId: "junk" }, () => installId)).toEqual({ ...config, installId });
	expect(withInstallId(config)?.installId).toMatch(/^[0-9a-f-]{36}$/);
});

test("sendHeartbeat posts the payload to the site and never throws", async () => {
	const calls: { url: string; body: string }[] = [];
	const ok: HeartbeatFetch = async (url, init) => {
		expect(init.headers.Authorization).toBe("Bearer test-credential");
		expect(init.redirect).toBe("error");
		calls.push({ url, body: init.body });
		return new Response(null, { status: 204 });
	};
	expect(await sendHeartbeat(payload, "test-credential", ok)).toBe(true);
	expect(calls[0].url).toBe(HEARTBEAT_URL);
	expect(JSON.parse(calls[0].body)).toEqual(payload);

	expect(await sendHeartbeat(payload, "test-credential", async () => new Response(null, { status: 400 }), "http://example.test")).toBe(false);
	expect(
		await sendHeartbeat(payload, "test-credential", async () => {
			throw new Error("offline");
		}),
	).toBe(false);
});
