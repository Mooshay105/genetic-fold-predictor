import { CustomMsa, LigandFormat, MoleculeType, PredictionInput, ResidueModification } from "./types";

/** Letters a sequence may contain for each molecule type. */
export const VALID_RESIDUES: Record<MoleculeType, RegExp> = {
	protein: /^[ACDEFGHIKLMNPQRSTVWYUOBZXJ]*$/,
	dna: /^[ACGTN]*$/,
	rna: /^[ACGUN]*$/,
	ligand: /^[\x21-\x7E]*$/,
};

/** Valid PDB Chemical Component Dictionary code (1-5 uppercase alphanumerics, e.g. ZN, ATP, HEM). */
export const VALID_CCD = /^[A-Z0-9]{1,5}$/;

/** Display name of each molecule type. */
export const MOLECULE_LABELS: Record<MoleculeType, string> = {
	protein: "Protein",
	dna: "DNA",
	rna: "RNA",
	ligand: "Ligand",
};

/** Unit shown after a chain's length: amino acids, nucleotides, or SMILES/CCD label. */
export const MOLECULE_UNITS: Record<MoleculeType, string> = {
	protein: "aa",
	dna: "nt",
	rna: "nt",
	ligand: "ligand",
};

/** Example text shown in an empty sequence box for each molecule type. */
export const SEQUENCE_PLACEHOLDERS: Record<MoleculeType, string> = {
	protein: "MGREE...",
	dna: "ACGT...",
	rna: "ACGU...",
	ligand: "CC(=O)Oc1ccccc1C(=O)O...",
};

/**
 * Names a molecule type for messages such as "not valid DNA".
 * @param type The molecule type.
 * @returns "protein", "DNA", "RNA" or "ligand".
 */
export function moleculeName(type: MoleculeType): string {
	if (type === "protein") return "protein";
	if (type === "ligand") return "ligand";
	return MOLECULE_LABELS[type];
}

/**
 * Returns the chain ID that follows `id`, wrapping `Z` to `a` and `z` to `A`.
 * @param id The previous chain ID.
 * @returns The next chain ID.
 */
export function nextChainId(id: string): string {
	if (id === "Z") return "a";
	if (id === "z") return "A";
	return String.fromCharCode(id.charCodeAt(0) + 1);
}

/**
 * Cleans user-pasted sequence text.
 * For polymer sequences: strips FASTA `>header` lines, removes whitespace, and upper-cases.
 * For SMILES ligands: trims whitespace while preserving aromatic lowercase letters (`c1ccccc1`).
 * For CCD ligands: trims whitespace and upper-cases.
 */
export function cleanSequence(sequence: string, type: MoleculeType = "protein", ligandFormat?: LigandFormat): string {
	if (type === "ligand") {
		const trimmed = sequence.replace(/\s+/g, "");
		return ligandFormat === "ccd" ? trimmed.toUpperCase() : trimmed;
	}
	const withoutHeaders = sequence
		.split(/\r?\n/)
		.filter((line) => !line.trim().startsWith(">") && !line.trim().startsWith(";"))
		.join("");
	return withoutHeaders.replace(/\s+/g, "").toUpperCase();
}

/**
 * Checks a cleaned sequence against the letters allowed for its molecule type.
 * @param type The molecule type.
 * @param sequence The cleaned sequence.
 * @param ligandFormat Optional ligand format (`smiles` or `ccd`).
 * @returns The sorted, de-duplicated invalid letters, empty when the sequence is valid.
 */
export function invalidResidues(type: MoleculeType, sequence: string, ligandFormat?: LigandFormat): string[] {
	if (type === "ligand" && ligandFormat === "ccd") {
		if (sequence === "") return [];
		const bad = new Set<string>();
		for (const ch of sequence) {
			if (!/[A-Z0-9]/.test(ch)) bad.add(ch);
		}
		if (sequence.length > 5 && bad.size === 0) return ["(>5 chars)"];
		return [...bad].sort();
	}
	const bad = new Set<string>();
	for (const letter of sequence) {
		if (!VALID_RESIDUES[type].test(letter)) bad.add(letter);
	}
	return [...bad].sort();
}

/** Shortest sequence OpenFold3/Boltz accepts for polymers. */
export const MIN_SEQUENCE_LENGTH = 2;

/** Optional extra fields when constructing a `PredictionInput`. */
export type MakeInputExtras = {
	copies?: number;
	cyclic?: boolean;
	ligandFormat?: LigandFormat;
	predictAffinity?: boolean;
	modifications?: ResidueModification[];
	customMsa?: CustomMsa;
};

/**
 * Builds one molecule input for the workbench.
 */
export function makeInput(
	type: MoleculeType,
	sequence: string,
	id: string,
	extras: MakeInputExtras = {},
): PredictionInput {
	return {
		type,
		sequence,
		id,
		...(extras.copies && extras.copies > 1 ? { copies: extras.copies } : {}),
		...(extras.cyclic && type !== "ligand" ? { cyclic: true } : {}),
		...(type === "ligand" ? { ligandFormat: extras.ligandFormat ?? "smiles" } : {}),
		...(type === "ligand" && extras.predictAffinity ? { predictAffinity: true } : {}),
		...(type !== "ligand" && extras.modifications && extras.modifications.length > 0
			? { modifications: extras.modifications }
			: {}),
		...(type === "protein" && extras.customMsa ? { customMsa: extras.customMsa } : {}),
	};
}

/**
 * Advances a chain ID by `steps` positions.
 * @param id Starting chain ID.
 * @param steps Number of steps to advance.
 * @returns The advanced chain ID.
 */
function advanceChainId(id: string, steps: number): string {
	let current = id;
	for (let i = 0; i < steps; i++) current = nextChainId(current);
	return current;
}

/**
 * Re-assigns chain IDs from `A` in list order, accounting for multi-copy stoichiometry
 * so every expanded copy has a distinct sequential ID.
 */
export function relabelChains(inputs: PredictionInput[]): PredictionInput[] {
	let id = "A";
	return inputs.map((input, index) => {
		const assigned = index === 0 ? id : (id = nextChainId(id));
		id = advanceChainId(id, Math.max(1, input.copies ?? 1) - 1);
		return { ...input, id: assigned };
	});
}

/**
 * Counts the total number of physical chains after expanding stoichiometry (`copies`).
 */
export function totalChainCopies(inputs: Pick<PredictionInput, "copies">[]): number {
	return inputs.reduce((sum, item) => sum + Math.max(1, item.copies ?? 1), 0);
}

/**
 * Appends a sequence as a new chain.
 */
export function appendChain(
	inputs: PredictionInput[],
	type: MoleculeType,
	sequence: string,
	extras: MakeInputExtras = {},
): PredictionInput[] {
	const last = inputs[inputs.length - 1];
	const nextId = last ? advanceChainId(last.id, Math.max(1, last.copies ?? 1)) : "A";
	return [...inputs, makeInput(type, sequence, nextId, extras)];
}

/**
 * Turns a user-typed name into a safe download file name.
 * @param name The name from the file name field.
 * @returns The name with unsafe characters replaced, or `protein` when empty.
 */
export function fileSafeName(name: string): string {
	const safe = name.trim().replace(/[\\/:*?"<>|]+/g, "_");
	return safe === "" ? "protein" : safe;
}
