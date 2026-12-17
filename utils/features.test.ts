import { expect, test } from "bun:test";
import { MAX_DESIGN_INPUT_CHARS, isDesignEnabled } from "./features";

test("design is off unless FEATURE_DESIGN is set to an on value", () => {
	expect(isDesignEnabled({})).toBe(false);
	expect(isDesignEnabled({ FEATURE_DESIGN: "" })).toBe(false);
	expect(isDesignEnabled({ FEATURE_DESIGN: "0" })).toBe(false);
	expect(isDesignEnabled({ FEATURE_DESIGN: "false" })).toBe(false);
	expect(isDesignEnabled({ FEATURE_DESIGN: "maybe" })).toBe(false);
	expect(isDesignEnabled({ FEATURE_DESIGN: "1" })).toBe(true);
	expect(isDesignEnabled({ FEATURE_DESIGN: " TRUE " })).toBe(true);
	expect(isDesignEnabled({ FEATURE_DESIGN: "on" })).toBe(true);
	expect(isDesignEnabled({ FEATURE_DESIGN: "yes" })).toBe(true);
});

test("reads process.env by default", () => {
	const saved = process.env.FEATURE_DESIGN;
	try {
		delete process.env.FEATURE_DESIGN;
		expect(isDesignEnabled()).toBe(false);
		process.env.FEATURE_DESIGN = "1";
		expect(isDesignEnabled()).toBe(true);
	} finally {
		if (saved === undefined) delete process.env.FEATURE_DESIGN;
		else process.env.FEATURE_DESIGN = saved;
	}
});

test("keeps design inputs under the server action body limit", () => {
	expect(MAX_DESIGN_INPUT_CHARS).toBeLessThan(1_000_000);
});
