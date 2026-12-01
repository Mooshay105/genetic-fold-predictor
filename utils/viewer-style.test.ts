import { expect, test } from "bun:test";
import {
	COLOR_LABELS,
	ColorScheme,
	DEFAULT_VIEWER_STYLE,
	VIEWER_BACKGROUND,
	REPRESENTATION_LABELS,
	Representation,
	toLigandMol3DStyle,
	toMol3DStyle,
} from "./viewer-style";

const REPRESENTATIONS = Object.keys(REPRESENTATION_LABELS) as Representation[];
const COLORS = Object.keys(COLOR_LABELS) as ColorScheme[];

test("starts as a still pLDDT-coloured cartoon with surface off", () => {
	expect(DEFAULT_VIEWER_STYLE).toEqual({
		representation: "cartoon",
		color: "plddt",
		spin: false,
		surface: false,
	});
	const style = toMol3DStyle(DEFAULT_VIEWER_STYLE) as { cartoon: { colorfunc: (atom: { b?: number }) => string } };
	expect(typeof style.cartoon.colorfunc).toBe("function");
	expect(style.cartoon.colorfunc({ b: 95 })).toBe("#0053D6");
	expect(style.cartoon.colorfunc({ b: 40 })).toBe("#FF7D45");
});

test("scales 0..1 pLDDT B-factors when unitScalePlddt is enabled", () => {
	const style = toMol3DStyle(DEFAULT_VIEWER_STYLE, true) as {
		cartoon: { colorfunc: (atom: { b?: number }) => string };
	};
	expect(style.cartoon.colorfunc({ b: 0.95 })).toBe("#0053D6");
	expect(style.cartoon.colorfunc({ b: 0.4 })).toBe("#FF7D45");
});

test("maps each colour scheme to its 3Dmol.js option", () => {
	const base = { representation: "stick" as const, spin: false, surface: false };
	expect(toMol3DStyle({ ...base, color: "spectrum" })).toEqual({ stick: { color: "spectrum" } });
	expect(toMol3DStyle({ ...base, color: "chain" })).toEqual({ stick: { colorscheme: "chain" } });
	expect(toMol3DStyle({ ...base, color: "secondary" })).toEqual({ stick: { colorscheme: "ssJmol" } });
	expect(toMol3DStyle({ ...base, color: "element" })).toEqual({ stick: { colorscheme: "default" } });
	const hydro = toMol3DStyle({ ...base, color: "hydrophobicity" }) as {
		stick: { colorfunc: (atom: { resn?: string }) => string };
	};
	expect(typeof hydro.stick.colorfunc).toBe("function");
	expect(hydro.stick.colorfunc({ resn: "ILE" })).not.toBe(hydro.stick.colorfunc({ resn: "ARG" }));
});

test("every representation and colour combination builds one style key", () => {
	for (const representation of REPRESENTATIONS) {
		for (const color of COLORS) {
			const style = toMol3DStyle({ representation, color, spin: true, surface: false }) as Record<string, object>;
			expect(Object.keys(style)).toEqual([representation]);
			expect(Object.keys(style[representation])).toHaveLength(1);
		}
	}
});

test("returns a fresh object each time, so callers cannot change the shared options", () => {
	const spectrum = { representation: "cartoon" as const, color: "spectrum" as const, spin: false, surface: false };
	const first = toMol3DStyle(spectrum) as { cartoon: Record<string, string> };
	first.cartoon.color = "white";
	expect(toMol3DStyle(spectrum)).toEqual({ cartoon: { color: "spectrum" } });
});

test("every option has a label for the menus and builds ligand ball-and-stick style", () => {
	expect(REPRESENTATIONS.sort()).toEqual(["cartoon", "line", "sphere", "stick"]);
	expect(COLORS.sort()).toEqual(["chain", "element", "hydrophobicity", "plddt", "secondary", "spectrum"]);
	for (const label of [...Object.values(REPRESENTATION_LABELS), ...Object.values(COLOR_LABELS)]) {
		expect(label.trim()).not.toBe("");
	}
	expect(toLigandMol3DStyle()).toMatchObject({ stick: { radius: 0.2 }, sphere: { scale: 0.25 } });
});

test("the viewer background is a hex colour", () => {
	expect(VIEWER_BACKGROUND).toMatch(/^#[0-9a-f]{6}$/i);
});
