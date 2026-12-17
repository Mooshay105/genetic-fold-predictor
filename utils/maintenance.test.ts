import { expect, test } from "bun:test";
import { maintenanceEnabled, maintenanceResponse } from "./maintenance";

const production = { VERCEL: "1", VERCEL_ENV: "production", NODE_ENV: "production" };
const preview = { ...production, VERCEL_ENV: "preview" };

test("only a resolved boolean can open production, even if main is promoted", async () => {
	for (const value of [true, false]) {
		for (const env of [production, preview]) {
			const calls: unknown[] = [];
			expect(await maintenanceEnabled(env, async (key, fallback) => {
				calls.push([key, fallback]);
				return { value, reason: "fallthrough" };
			})).toBe(value);
			expect(calls).toEqual([["maintenance-mode", env === production]]);
		}
	}
});

test("missing or malformed flag results and outages keep production closed", async () => {
	for (const evaluate of [
		async () => ({ reason: "error", value: false }),
		async () => ({ reason: "fallthrough", value: "false" }),
		async () => { throw new Error("offline"); },
	]) {
		expect(await maintenanceEnabled(production, evaluate)).toBe(true);
		expect(await maintenanceEnabled({ NODE_ENV: "production" }, evaluate)).toBe(true);
		expect(await maintenanceEnabled({ VERCEL: "1" }, evaluate)).toBe(true);
		expect(await maintenanceEnabled(preview, evaluate)).toBe(false);
	}
});

test("local development needs no Vercel credentials", async () => {
	let calls = 0;
	expect(await maintenanceEnabled({ NODE_ENV: "development" }, async () => {
		calls++;
		return { reason: "fallthrough", value: true };
	})).toBe(false);
	expect(calls).toBe(0);
});

test("maintenance covers direct pages, API routes, server actions and HEAD without caching", async () => {
	for (const path of ["/", "/docs", "/app", "/app/billing", "/privacy"]) {
		const response = maintenanceResponse(path, "GET");
		expect(response.status).toBe(503);
		expect(response.headers.get("cache-control")).toContain("no-store");
		expect(response.headers.get("retry-after")).toBe("3600");
		const html = await response.text();
		expect(html).toContain("Under maintenance");
		expect(html).not.toContain("<script");
	}
	for (const [path, method] of [["/api", "GET"], ["/api/version", "GET"], ["/api/heartbeat", "POST"], ["/app", "POST"]]) {
		const response = maintenanceResponse(path, method);
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ error: "Protein Fold Predictor is under maintenance." });
	}
	expect(await maintenanceResponse("/", "HEAD").text()).toBe("");
});
