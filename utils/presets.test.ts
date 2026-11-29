import { expect, test } from "bun:test";
import { Preset, VALID_RESIDUES, presetSequences, toMoleculeType } from "./chains";
import { PRESETS, presetSummary, searchPresets } from "./presets";

function preset(overrides: Partial<Preset>): Preset {
	return {
		name: "Test",
		multipleSingleLetterAminoAcidChains: false,
		link: "https://example.com",
		from: "Example",
		type: "protein",
		...overrides,
	};
}

test("an empty or blank search returns every preset", () => {
	expect(searchPresets("")).toBe(PRESETS);
	expect(searchPresets("   ")).toBe(PRESETS);
});

test("search matches name, source and type without caring about case", () => {
	const byName = PRESETS[0].name;
	expect(searchPresets(byName.toUpperCase())).toContain(PRESETS[0]);
	expect(searchPresets(`  ${PRESETS[0].from.toLowerCase()}  `)).toContain(PRESETS[0]);
	const dna = searchPresets("dna");
	expect(dna.length).toBeGreaterThan(0);
	expect(dna.every((item) => `${item.name} ${item.from} ${item.type}`.toLowerCase().includes("dna"))).toBe(true);
	expect(searchPresets("zzz-no-such-preset")).toEqual([]);
});

test("summaries count chains and use the right unit", () => {
	expect(presetSummary(preset({ singleLetterAminoAcidChain: "MGREE" }))).toBe("5 aa");
	expect(
		presetSummary(
			preset({ type: "dna", multipleSingleLetterAminoAcidChains: true, singleLetterAminoAcidChains: ["ACGT", "TTGG"] }),
		),
	).toBe("2 chains, 8 nt");
	expect(presetSummary(preset({ type: "rna", singleLetterAminoAcidChain: "ACGU" }))).toBe("4 nt");
	expect(presetSummary(preset({ type: "lipid", singleLetterAminoAcidChain: "MG" }))).toBe("2 aa");
	expect(presetSummary(preset({}))).toBe("0 aa");
});

test("every bundled preset is valid for the molecule type it claims", () => {
	const names = new Set<string>();
	for (const item of PRESETS) {
		expect(names.has(item.name)).toBe(false);
		names.add(item.name);
		expect(["protein", "dna", "rna"]).toContain(item.type);
		expect(item.link).toMatch(/^https?:\/\//);
		const sequences = presetSequences(item);
		expect(sequences.length).toBeGreaterThan(0);
		if (item.multipleSingleLetterAminoAcidChains) {
			expect(item.singleLetterAminoAcidChains?.length).toBe(sequences.length);
		}
		for (const sequence of sequences) {
			expect(sequence.length).toBeGreaterThanOrEqual(2);
			expect(VALID_RESIDUES[toMoleculeType(item.type)].test(sequence)).toBe(true);
		}
	}
});
