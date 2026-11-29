import { expect, test } from "bun:test";
import {
	COLOR_LABELS,
	ColorScheme,
	DEFAULT_VIEWER_STYLE,
	REPRESENTATION_LABELS,
	Representation,
	toMol3DStyle,
} from "./viewer-style";

const REPRESENTATIONS = Object.keys(REPRESENTATION_LABELS) as Representation[];
const COLORS = Object.keys(COLOR_LABELS) as ColorScheme[];

test("starts as a still rainbow cartoon", () => {
	expect(DEFAULT_VIEWER_STYLE).toEqual({ representation: "cartoon", color: "spectrum", spin: false });
	expect(toMol3DStyle(DEFAULT_VIEWER_STYLE)).toEqual({ cartoon: { color: "spectrum" } });
});

test("maps each colour scheme to its 3Dmol.js option", () => {
	const base = { representation: "stick" as const, spin: false };
	expect(toMol3DStyle({ ...base, color: "spectrum" })).toEqual({ stick: { color: "spectrum" } });
	expect(toMol3DStyle({ ...base, color: "chain" })).toEqual({ stick: { colorscheme: "chain" } });
	expect(toMol3DStyle({ ...base, color: "secondary" })).toEqual({ stick: { colorscheme: "ssJmol" } });
	expect(toMol3DStyle({ ...base, color: "element" })).toEqual({ stick: { colorscheme: "default" } });
});

test("every representation and colour combination builds one style key", () => {
	for (const representation of REPRESENTATIONS) {
		for (const color of COLORS) {
			const style = toMol3DStyle({ representation, color, spin: true }) as Record<string, object>;
			expect(Object.keys(style)).toEqual([representation]);
			expect(Object.keys(style[representation])).toHaveLength(1);
		}
	}
});

test("returns a fresh object each time, so callers cannot change the shared options", () => {
	const first = toMol3DStyle(DEFAULT_VIEWER_STYLE) as { cartoon: Record<string, string> };
	first.cartoon.color = "white";
	expect(toMol3DStyle(DEFAULT_VIEWER_STYLE)).toEqual({ cartoon: { color: "spectrum" } });
});

test("every option has a label for the menus", () => {
	expect(REPRESENTATIONS.sort()).toEqual(["cartoon", "line", "sphere", "stick"]);
	expect(COLORS.sort()).toEqual(["chain", "element", "secondary", "spectrum"]);
	for (const label of [...Object.values(REPRESENTATION_LABELS), ...Object.values(COLOR_LABELS)]) {
		expect(label.trim()).not.toBe("");
	}
});
