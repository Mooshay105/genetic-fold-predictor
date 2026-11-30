import { expect, test } from "bun:test";
import {
	detectUnitScalePlddt,
	downsampleMatrix,
	normalizeConfidence,
	parseResidues,
	plddtBandLabel,
	plddtColor,
	summarizeResidues,
} from "./confidence";

const SAMPLE_PDB = `
ATOM      1  N   MET A   1       1.000   2.000   3.000  1.00 92.50           N
ATOM      2  CA  MET A   1       2.000   2.000   3.000  1.00 94.00           C
ATOM      3  CA  ALA A   2       5.000   2.000   3.000  1.00 78.20           C
ATOM      4  CA  GLY B   1       8.000   2.000   3.000  1.00 55.00           C
HETATM    5  C1  ATP C   1      10.000   2.000   3.000  1.00 81.00           C
END
`.trim();

const SAMPLE_CIF_UNIT_SCALE = `
data_model
loop_
_atom_site.group_PDB
_atom_site.label_atom_id
_atom_site.label_comp_id
_atom_site.auth_asym_id
_atom_site.auth_seq_id
_atom_site.Cartn_x
_atom_site.Cartn_y
_atom_site.Cartn_z
_atom_site.B_iso_or_equiv
ATOM CA MET A 1 1.0 2.0 3.0 0.95
ATOM CA GLY A 2 4.0 2.0 3.0 0.62
HETATM ZN ZN B 1 6.0 2.0 3.0 0.88
`.trim();

test("parses PDB residues, chains, ligands and summary statistics", () => {
	const residues = parseResidues(SAMPLE_PDB, "pdb");
	expect(residues).toHaveLength(4);
	expect(residues[0]).toMatchObject({ chain: "A", resName: "MET", letter: "M", resSeq: 1, plddt: 93.25, isHet: false });
	expect(residues[1]).toMatchObject({ chain: "A", resName: "ALA", letter: "A", resSeq: 2, plddt: 78.2 });
	expect(residues[2]).toMatchObject({ chain: "B", resName: "GLY", letter: "G", resSeq: 1, plddt: 55 });
	expect(residues[3]).toMatchObject({ chain: "C", resName: "ATP", isHet: true });

	const summary = summarizeResidues(residues);
	expect(summary.chains).toHaveLength(3);
	expect(summary.chains[0]).toMatchObject({ chain: "A", length: 2, isLigand: false });
	expect(summary.chains[2]).toMatchObject({ chain: "C", isLigand: true });
	expect(summary.meanPlddt).toBeCloseTo((93.25 + 78.2 + 55 + 81) / 4, 2);
});

test("detects 0..1 pLDDT B-factors in mmCIF and scales them to 0..100", () => {
	expect(detectUnitScalePlddt(SAMPLE_PDB, "pdb")).toBe(false);
	expect(detectUnitScalePlddt(SAMPLE_CIF_UNIT_SCALE, "cif")).toBe(true);

	const residues = parseResidues(SAMPLE_CIF_UNIT_SCALE, "cif");
	expect(residues).toHaveLength(3);
	expect(residues[0].plddt).toBeCloseTo(95, 1);
	expect(residues[1].plddt).toBeCloseTo(62, 1);
	expect(residues[2]).toMatchObject({ chain: "B", resName: "ZN", isHet: true });
});

test("maps pLDDT values to AlphaFold colour bands and labels", () => {
	expect(plddtColor(95)).toBe("#0053D6");
	expect(plddtBandLabel(95)).toBe("Very high");
	expect(plddtColor(80)).toBe("#65CBF3");
	expect(plddtBandLabel(80)).toBe("Confident");
	expect(plddtColor(60)).toBe("#FFDB13");
	expect(plddtBandLabel(60)).toBe("Low");
	expect(plddtColor(35)).toBe("#FF7D45");
	expect(plddtBandLabel(35)).toBe("Very low");
});

test("downsamples large PAE matrices while preserving small ones", () => {
	const small = [
		[1, 2],
		[3, 4],
	];
	expect(downsampleMatrix(small, 10)).toEqual(small);

	const big = Array.from({ length: 20 }, (_, r) => Array.from({ length: 20 }, (_, c) => r + c));
	const down = downsampleMatrix(big, 5);
	expect(down).toHaveLength(5);
	expect(down[0]).toHaveLength(5);
});

test("normalizes Boltz-2 confidence and affinity JSON payloads", () => {
	const normalized = normalizeConfidence(
		{
			confidence_score: 0.89,
			ptm: 0.91,
			iptm: 0.85,
			ligand_iptm: 0.82,
			protein_iptm: 0.87,
			complex_plddt: 0.88,
			complex_iplddt: 0.84,
			complex_pde: 1.25,
			chains_ptm: { A: 0.92 },
		},
		{ affinity_pred_value: -1.7, affinity_probability_binary: 0.93 },
	);
	expect(normalized.confidenceScore).toBe(0.89);
	expect(normalized.ptm).toBe(0.91);
	expect(normalized.iptm).toBe(0.85);
	expect(normalized.ligandIptm).toBe(0.82);
	expect(normalized.complexPlddt).toBeCloseTo(88, 1);
	expect(normalized.complexIplddt).toBeCloseTo(84, 1);
	expect(normalized.affinity).toEqual({ predValue: -1.7, probabilityBinary: 0.93 });
});
