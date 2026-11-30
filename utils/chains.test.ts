import { expect, test } from "bun:test";
import {
	appendChain,
	appendPreset,
	cleanSequence,
	fileSafeName,
	invalidResidues,
	makeInput,
	MIN_SEQUENCE_LENGTH,
	MOLECULE_LABELS,
	MOLECULE_UNITS,
	moleculeName,
	nextChainId,
	presetSequences,
	relabelChains,
	SEQUENCE_PLACEHOLDERS,
	toMoleculeType,
	VALID_RESIDUES,
	type Preset,
} from "./chains";
import { MoleculeType } from "./types";

test("nextChainId steps and wraps", () => {
	expect(nextChainId("A")).toBe("B");
	expect(nextChainId("Z")).toBe("a");
	expect(nextChainId("a")).toBe("b");
	expect(nextChainId("z")).toBe("A");
});

test("cleanSequence strips whitespace and upper-cases", () => {
	expect(cleanSequence(" mgr\nee pl\t")).toBe("MGREEPL");
});

test("invalidResidues reports letters not allowed for the type", () => {
	expect(invalidResidues("dna", "ACGTU")).toEqual(["U"]);
	expect(invalidResidues("rna", "ACGUT")).toEqual(["T"]);
	expect(invalidResidues("protein", "MGRE1E!")).toEqual(["!", "1"]);
	expect(invalidResidues("protein", "MGREE")).toEqual([]);
});

test("appendChain assigns the next ID and builds the MSA", () => {
	const one = appendChain([], "protein", "MGR");
	const two = appendChain(one, "dna", "ACGT");
	expect(two.map((input) => input.id)).toEqual(["A", "B"]);
	expect(two[0].msa?.main_db.csv.alignment).toBe("key,sequence\n-1,MGR");
	expect(two[1].msa).toBeUndefined();
	expect(one).toHaveLength(1);
});

test("relabelChains closes gaps after a removal", () => {
	const inputs = appendChain(appendChain(appendChain([], "protein", "A"), "protein", "C"), "protein", "D");
	expect(relabelChains([inputs[0], inputs[2]]).map((input) => input.id)).toEqual(["A", "B"]);
});

test("appendPreset adds every chain of a multi-chain preset", () => {
	const preset: Preset = {
		name: "DNA Example",
		multipleSingleLetterAminoAcidChains: true,
		singleLetterAminoAcidChains: ["AGG", "TCC"],
		link: "",
		from: "",
		type: "dna",
	};
	const inputs = appendPreset(appendChain([], "protein", "MGR"), preset);
	expect(inputs.map((input) => [input.id, input.type, input.sequence])).toEqual([
		["A", "protein", "MGR"],
		["B", "dna", "AGG"],
		["C", "dna", "TCC"],
	]);
});

test("fileSafeName replaces path characters and falls back when empty", () => {
	expect(fileSafeName("Homo Sapiens: C1QA")).toBe("Homo Sapiens_ C1QA");
	expect(fileSafeName("   ")).toBe("protein");
});

test("RNA chains get no MSA and count as nucleotides", () => {
	const chains = appendChain(appendChain([], "protein", "MGR"), "rna", "ACGU");
	expect(chains[1]).toEqual({ type: "rna", sequence: "ACGU", id: "B", output_format: "pdb" });
});

test("every molecule type has a label, unit, placeholder and alphabet", () => {
	const types: MoleculeType[] = ["protein", "dna", "rna"];
	expect(Object.keys(MOLECULE_LABELS).sort()).toEqual([...types].sort());
	for (const type of types) {
		expect(MOLECULE_LABELS[type]).not.toBe("");
		expect(["aa", "nt"]).toContain(MOLECULE_UNITS[type]);
		const example = SEQUENCE_PLACEHOLDERS[type].replace("...", "");
		expect(invalidResidues(type, example)).toEqual([]);
		expect(VALID_RESIDUES[type].test("")).toBe(true);
	}
	expect(MOLECULE_UNITS.protein).toBe("aa");
	expect(MOLECULE_UNITS.rna).toBe("nt");
});

test("names molecule types for messages", () => {
	expect(moleculeName("protein")).toBe("protein");
	expect(moleculeName("dna")).toBe("DNA");
	expect(moleculeName("rna")).toBe("RNA");
});

test("reads molecule types from untrusted text, defaulting to protein", () => {
	expect(toMoleculeType("dna")).toBe("dna");
	expect(toMoleculeType("rna")).toBe("rna");
	expect(toMoleculeType("protein")).toBe("protein");
	expect(toMoleculeType("RNA")).toBe("protein");
	expect(toMoleculeType(undefined)).toBe("protein");
	expect(toMoleculeType(7)).toBe("protein");
});

test("tells DNA and RNA apart by T and U", () => {
	expect(invalidResidues("dna", "ACGTN")).toEqual([]);
	expect(invalidResidues("rna", "ACGUN")).toEqual([]);
	expect(invalidResidues("rna", "acgu")).toEqual(["a", "c", "g", "u"]);
	expect(invalidResidues("protein", "UOBZXJ")).toEqual([]);
});

test("only protein chains get a single-sequence MSA", () => {
	expect(makeInput("protein", "MG", "A").msa?.main_db.csv).toEqual({ alignment: "key,sequence\n-1,MG", format: "csv" });
	expect(makeInput("dna", "AC", "B").msa).toBeUndefined();
	expect(makeInput("rna", "AC", "C").msa).toBeUndefined();
	expect(makeInput("rna", "AC", "C").output_format).toBe("pdb");
});

test("lists a preset's chains for both preset shapes", () => {
	const base = { name: "x", link: "", from: "", type: "protein" };
	expect(presetSequences({ ...base, multipleSingleLetterAminoAcidChains: false, singleLetterAminoAcidChain: "MG" })).toEqual(["MG"]);
	expect(presetSequences({ ...base, multipleSingleLetterAminoAcidChains: false })).toEqual([]);
	expect(presetSequences({ ...base, multipleSingleLetterAminoAcidChains: true, singleLetterAminoAcidChains: ["A", "B"] })).toEqual(["A", "B"]);
	expect(presetSequences({ ...base, multipleSingleLetterAminoAcidChains: true })).toEqual([]);
});

test("RNA presets add RNA chains, and unknown types fall back to protein", () => {
	const rna = appendPreset([], {
		name: "r",
		link: "",
		from: "",
		type: "rna",
		multipleSingleLetterAminoAcidChains: false,
		singleLetterAminoAcidChain: "ACGU",
	});
	expect(rna.map((input) => input.type)).toEqual(["rna"]);
	const odd = appendPreset([], {
		name: "o",
		link: "",
		from: "",
		type: "peptide",
		multipleSingleLetterAminoAcidChains: false,
		singleLetterAminoAcidChain: "MG",
	});
	expect(odd[0].type).toBe("protein");
});

test("relabels from A through Z and a through z, wrapping after 52 chains", () => {
	const inputs = Array.from({ length: 53 }, () => makeInput("protein", "MG", "?"));
	const labelled = relabelChains(inputs);
	expect(labelled[0].id).toBe("A");
	expect(labelled[25].id).toBe("Z");
	expect(labelled[26].id).toBe("a");
	expect(labelled[51].id).toBe("z");
	expect(labelled[52].id).toBe("A");
	expect(new Set(labelled.slice(0, 52).map((input) => input.id)).size).toBe(52);
	expect(appendChain([makeInput("dna", "AC", "Q")], "rna", "AC")[1].id).toBe("R");
	expect(MIN_SEQUENCE_LENGTH).toBe(2);
});

test("fileSafeName keeps ordinary names and trims spaces", () => {
	expect(fileSafeName("  insulin  ")).toBe("insulin");
	expect(fileSafeName("a<b>c")).toBe("a_b_c");
	expect(fileSafeName("   ")).toBe("protein");
});
