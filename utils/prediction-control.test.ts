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

test("only main Preview can use fixed permission from the correct project and environment", async () => {
	const env = { VERCEL_ENV: "preview", VERCEL_GIT_COMMIT_REF: "main" };
	const flag = (preview: unknown) => ({ environments: { preview }, variants: [false, true] });
	const definitions = { "maintenance-mode": flag(0), "screening-available": flag(1), "predictions-enabled": flag(1) };
	const data = { environment: "preview", projectId: "prj_Gze7F5dQzskUOErDPIKRWDci4OuD", definitions };
	const read = async () => data;
	expect(await control.submissionsEnabled(env, read)).toBe(true);
	expect(await control.submissionsEnabled({ ...env, WORK_KILL_SWITCH: "1" }, read)).toBe(false);
	for (const ref of ["prod", "feature", undefined]) {
		expect(await control.submissionsEnabled({ ...env, VERCEL_GIT_COMMIT_REF: ref }, read)).toBe(false);
	}
	for (const input of [null, {}, { ...data, projectId: "wrong" }, { ...data, environment: "production" }]) {
		expect(await control.submissionsEnabled(env, async () => input)).toBe(false);
	}
	expect(await control.submissionsEnabled(env, async () => { throw new Error("offline"); })).toBe(false);
	for (const key of Object.keys(definitions)) {
		const expected = key === "maintenance-mode" ? 0 : 1;
		const withFlag = (value: unknown) => control.submissionsEnabled(env, async () => ({
			...data, definitions: { ...definitions, [key]: value },
		}));
		expect(await withFlag(flag({ fallthrough: expected }))).toBe(true);
		expect(await withFlag({ environments: { preview: 1 - expected }, variants: [true, false] })).toBe(true);
		for (const value of [
			undefined, flag(1 - expected), flag(3), flag("1"), flag({ reuse: "production" }),
			flag({ fallthrough: expected, rules: [{}] }), flag({ fallthrough: { type: "split" } }),
			{ ...flag(expected), experiment: {} }, { ...flag(expected), variants: ["false", "true"] },
		]) expect(await withFlag(value)).toBe(false);
	}
});
