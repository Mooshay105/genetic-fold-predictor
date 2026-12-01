import { plddtColor } from "./confidence";

/** How the structure is drawn. */
export type Representation = "cartoon" | "stick" | "sphere" | "line";

/** How the structure is coloured. */
export type ColorScheme = "plddt" | "spectrum" | "chain" | "secondary" | "hydrophobicity" | "element";

/** Display settings for the 3D viewer. */
export type ViewerStyle = {
	/** Drawing style for polymers. */
	representation: Representation;
	/** Colouring scheme. */
	color: ColorScheme;
	/** Whether the model spins around the Y axis. */
	spin: boolean;
	/** Whether to overlay a translucent molecular surface. */
	surface?: boolean;
};

/** The look a fresh viewer starts with (pLDDT confidence coloring is standard for predicted structures). */
export const DEFAULT_VIEWER_STYLE: ViewerStyle = {
	representation: "cartoon",
	color: "plddt",
	spin: false,
	surface: false,
};

/** Background colour of the 3D viewer; matches the page background. */
export const VIEWER_BACKGROUND = "#121212";

/** Menu labels for each representation. */
export const REPRESENTATION_LABELS: Record<Representation, string> = {
	cartoon: "Cartoon",
	stick: "Sticks",
	sphere: "Spacefill",
	line: "Wireframe",
};

/** Menu labels for each colour scheme. */
export const COLOR_LABELS: Record<ColorScheme, string> = {
	plddt: "pLDDT confidence",
	spectrum: "Rainbow",
	chain: "By chain",
	secondary: "Secondary",
	hydrophobicity: "Hydrophobicity",
	element: "By element",
};

/** Kyte-Doolittle hydropathy index by 3-letter residue name. */
const KYTE_DOOLITTLE: Record<string, number> = {
	ILE: 4.5, VAL: 4.2, LEU: 3.8, PHE: 2.8, CYS: 2.5,
	MET: 1.9, ALA: 1.8, GLY: -0.4, THR: -0.7, SER: -0.8,
	TRP: -0.9, TYR: -1.3, PRO: -1.6, HIS: -3.2, GLU: -3.5,
	GLN: -3.5, ASP: -3.5, ASN: -3.5, LYS: -3.9, ARG: -4.5,
};

/** Maps a residue's Kyte-Doolittle hydropathy score to a blue (polar) -> white -> orange (hydrophobic) color. */
export function hydrophobicityColor(resName: string): string {
	const kd = KYTE_DOOLITTLE[resName.toUpperCase()];
	if (kd === undefined) return "#B0B8C4";
	if (kd >= 2.5) return "#D95F02";
	if (kd >= 0.5) return "#FDAE6B";
	if (kd >= -1.5) return "#E5E7EB";
	if (kd >= -3.5) return "#74ADD1";
	return "#2B6CB0";
}

const STATIC_COLOR_OPTIONS: Record<Exclude<ColorScheme, "plddt" | "hydrophobicity">, object> = {
	spectrum: { color: "spectrum" },
	chain: { colorscheme: "chain" },
	secondary: { colorscheme: "ssJmol" },
	element: { colorscheme: "default" },
};

/**
 * Builds the 3Dmol.js style object for a polymer representation and colour scheme.
 * @param style The display settings.
 * @param unitScalePlddt True when the file stores pLDDT in 0..1 rather than 0..100.
 */
export function toMol3DStyle(style: ViewerStyle, unitScalePlddt = false): object {
	if (style.color === "plddt") {
		const scale = unitScalePlddt ? 100 : 1;
		return {
			[style.representation]: {
				colorfunc: (atom: { b?: number }) => plddtColor((atom.b ?? 0) * scale),
			},
		};
	}
	if (style.color === "hydrophobicity") {
		return {
			[style.representation]: {
				colorfunc: (atom: { resn?: string }) => hydrophobicityColor(atom.resn ?? ""),
			},
		};
	}
	return { [style.representation]: { ...STATIC_COLOR_OPTIONS[style.color] } };
}

/**
 * Style applied to non-polymer HETATM ligands/ions so they remain clearly visible
 * in ball-and-stick mode even when polymers are shown as cartoon.
 */
export function toLigandMol3DStyle(): object {
	return {
		stick: { radius: 0.2, colorscheme: "greenCarbon" },
		sphere: { scale: 0.25, colorscheme: "greenCarbon" },
	};
}
