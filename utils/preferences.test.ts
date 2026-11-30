import { expect, test } from "bun:test";
import { DEFAULT_FONT, EXPERIENCES, FONT_COOKIE, FONTS, parseExperience, parseFont, readPreferences } from "./preferences";

test("parseFont accepts every listed typeface and nothing else", () => {
	for (const font of Object.keys(FONTS)) expect(parseFont(font)).toBe(font as keyof typeof FONTS);
	expect(parseFont("win98")).toBeNull();
	expect(parseFont("COMIC")).toBeNull();
	expect(parseFont("toString")).toBeNull();
	expect(parseFont(undefined)).toBeNull();
	expect(parseFont(3)).toBeNull();
});

test("the default typeface is Comic Neue and the cookie has a name", () => {
	expect(DEFAULT_FONT).toBe("comic");
	expect(FONTS[DEFAULT_FONT].label).toBe("Comic Neue");
	expect(FONT_COOKIE).toBe("font");
});

test("parseExperience accepts the three sign-up choices and nothing else", () => {
	expect(Object.keys(EXPERIENCES)).toEqual(["learner", "scientist", "expert"]);
	for (const experience of Object.keys(EXPERIENCES)) expect(parseExperience(experience)).toBe(experience as keyof typeof EXPERIENCES);
	expect(parseExperience("")).toBeNull();
	expect(parseExperience("constructor")).toBeNull();
	expect(parseExperience(null)).toBeNull();
});

test("readPreferences keeps valid values and drops the rest", () => {
	expect(readPreferences({ font: "roboto", experience: "expert", other: 1 })).toEqual({ font: "roboto", experience: "expert" });
	expect(readPreferences({ font: "papyrus", experience: 2 })).toEqual({ font: null, experience: null });
	expect(readPreferences(undefined)).toEqual({ font: null, experience: null });
	expect(readPreferences("font")).toEqual({ font: null, experience: null });
});

test("every typeface has a label and a CSS stack", () => {
	for (const font of Object.values(FONTS)) {
		expect(font.label.length).toBeGreaterThan(0);
		expect(font.stack).toMatch(/(cursive|sans-serif)$/);
	}
});
