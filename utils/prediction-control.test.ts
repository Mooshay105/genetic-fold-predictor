import { expect, test, spyOn } from "bun:test";
import * as control from "./prediction-control";
import { GET } from "../app/api/predictions/route";

test("only an explicit global enablement opens the switch", async () => {
	expect(await control.predictionsEnabled(async (key, fallback) => {
		expect([key, fallback]).toEqual(["predictions-enabled", false]);
		return { reason: "fallthrough", outcomeType: "value", value: true };
	})).toBe(true);
	for (const result of [
		{ reason: "error", outcomeType: "value", value: true },
		{ reason: "fallthrough", value: true },
		{ reason: "fallthrough", outcomeType: "split", value: true },
		{ reason: "fallthrough", outcomeType: "rollout", value: true },
		{ reason: "fallthrough", outcomeType: "experiment", value: true },
		{ reason: "paused", outcomeType: "value", value: true },
		{ reason: "fallthrough", outcomeType: "value", value: "true" },
		{ reason: "fallthrough", outcomeType: "value", value: false },
		{ reason: "fallthrough" },
	]) expect(await control.predictionsEnabled(async () => result)).toBe(false);
	expect(await control.predictionsEnabled(async () => { throw new Error("offline"); })).toBe(false);
});

test("the control endpoint never caches permission", async () => {
	const flag = spyOn(control, "predictionsEnabled");
	try {
		for (const enabled of [true, false]) {
			flag.mockResolvedValue(enabled);
			const response = await GET();
			expect(response.headers.get("cache-control")).toContain("no-store");
			expect(await response.text()).toBe(enabled ? "enabled" : "paused");
		}
	} finally {
		flag.mockRestore();
	}
});
