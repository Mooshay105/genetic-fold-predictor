import { expect, test } from "bun:test";
import { THEME_COOKIE, VIEWER_BACKGROUND, parseTheme } from "./theme";

test("reads the win98 theme from its cookie value", () => {
	expect(parseTheme("win98")).toBe("win98");
});

test("falls back to modern for anything else", () => {
	expect(parseTheme("modern")).toBe("modern");
	expect(parseTheme(undefined)).toBe("modern");
	expect(parseTheme("")).toBe("modern");
	expect(parseTheme("WIN98")).toBe("modern");
	expect(parseTheme("win95")).toBe("modern");
});

test("every theme has a viewer background colour and the cookie has a name", () => {
	expect(THEME_COOKIE).toBe("theme");
	for (const theme of ["modern", "win98"] as const) {
		expect(VIEWER_BACKGROUND[theme]).toMatch(/^#[0-9a-f]{6}$/i);
	}
});
