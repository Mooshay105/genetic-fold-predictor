import { expect, test } from "bun:test";
import {
	appendChain,
	cleanSequence,
	fileSafeName,
	invalidResidues,
	makeInput,
	MIN_SEQUENCE_LENGTH,
	MOLECULE_LABELS,
	MOLECULE_UNITS,
	moleculeName,
	nextChainId,
	relabelChains,
	SEQUENCE_PLACEHOLDERS,
	VALID_RESIDUES,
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

test("appendChain assigns the next ID without mutating the input array", () => {
	const one = appendChain([], "protein", "MGR");
	const two = appendChain(one, "dna", "ACGT");
	expect(two.map((input) => input.id)).toEqual(["A", "B"]);
	expect(one).toHaveLength(1);
});

test("relabelChains closes gaps after a removal", () => {
	const inputs = appendChain(appendChain(appendChain([], "protein", "A"), "protein", "C"), "protein", "D");
	expect(relabelChains([inputs[0], inputs[2]]).map((input) => input.id)).toEqual(["A", "B"]);
});

test("fileSafeName replaces path characters and falls back when empty", () => {
	expect(fileSafeName("Homo Sapiens: C1QA")).toBe("Homo Sapiens_ C1QA");
	expect(fileSafeName("   ")).toBe("protein");
});

test("RNA chains carry no extra ligand or protein fields", () => {
	const chains = appendChain(appendChain([], "protein", "MGR"), "rna", "ACGU");
	expect(chains[1]).toEqual({ type: "rna", sequence: "ACGU", id: "B" });
});

test("every molecule type has a label, unit, placeholder and alphabet", () => {
	const types: MoleculeType[] = ["protein", "dna", "rna", "ligand"];
	expect(Object.keys(MOLECULE_LABELS).sort()).toEqual([...types].sort());
	for (const type of types) {
		expect(MOLECULE_LABELS[type]).not.toBe("");
		expect(["aa", "nt", "ligand"]).toContain(MOLECULE_UNITS[type]);
		const example = SEQUENCE_PLACEHOLDERS[type].replace("...", "");
		expect(invalidResidues(type, example)).toEqual([]);
		expect(VALID_RESIDUES[type].test("")).toBe(true);
	}
	expect(MOLECULE_UNITS.protein).toBe("aa");
	expect(MOLECULE_UNITS.rna).toBe("nt");
	expect(MOLECULE_UNITS.ligand).toBe("ligand");
});

test("names molecule types for messages", () => {
	expect(moleculeName("protein")).toBe("protein");
	expect(moleculeName("dna")).toBe("DNA");
	expect(moleculeName("rna")).toBe("RNA");
	expect(moleculeName("ligand")).toBe("ligand");
});

test("supports ligand SMILES/CCD cleaning and validation plus FASTA header stripping", () => {
	expect(cleanSequence(">sp|P01308\nMGR EE\n", "protein")).toBe("MGREE");
	expect(cleanSequence("  c1ccccc1 ", "ligand", "smiles")).toBe("c1ccccc1");
	expect(cleanSequence(" atp ", "ligand", "ccd")).toBe("ATP");
	expect(invalidResidues("ligand", "ATP", "ccd")).toEqual([]);
	expect(invalidResidues("ligand", "TOOLONG", "ccd")).toEqual(["(>5 chars)"]);
	expect(invalidResidues("ligand", "CC(=O)Oc1ccccc1C(=O)O", "smiles")).toEqual([]);
});

test("tells DNA and RNA apart by T and U", () => {
	expect(invalidResidues("dna", "ACGTN")).toEqual([]);
	expect(invalidResidues("rna", "ACGUN")).toEqual([]);
	expect(invalidResidues("rna", "acgu")).toEqual(["a", "c", "g", "u"]);
	expect(invalidResidues("protein", "UOBZXJ")).toEqual([]);
});

test("makeInput attaches extras only for compatible molecule types", () => {
	const msa = { format: "a3m" as const, content: ">q\nMG" };
	expect(makeInput("protein", "MG", "A", { customMsa: msa, copies: 2 })).toEqual({
		type: "protein",
		sequence: "MG",
		id: "A",
		copies: 2,
		customMsa: msa,
	});
	expect(makeInput("dna", "AC", "B", { customMsa: msa, copies: 1 })).toEqual({
		type: "dna",
		sequence: "AC",
		id: "B",
	});
	expect(makeInput("ligand", "CCO", "C", { cyclic: true, predictAffinity: true })).toEqual({
		type: "ligand",
		sequence: "CCO",
		id: "C",
		ligandFormat: "smiles",
		predictAffinity: true,
	});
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
