import { expect, test } from "bun:test";
import {
	detectMoleculeType,
	exportBoltzYaml,
	jobsToMetricsCsv,
	mmcifToPdb,
	parseBatchCsv,
	parseBoltzYaml,
	parseFasta,
	parseMutationScan,
} from "./bio-formats";

test("detectMoleculeType distinguishes DNA, RNA and protein", () => {
	expect(detectMoleculeType("ACGTACGT")).toBe("dna");
	expect(detectMoleculeType("ACGUAUGC")).toBe("rna");
	expect(detectMoleculeType("MKTAYIAKQRQ")).toBe("protein");
});

test("parseFasta parses multi-FASTA and UniProt headers", () => {
	const fasta = `
>sp|P01308|INS_HUMAN Insulin OS=Homo sapiens OX=9606
MALWMRLLPL
LALLALWGPD
>primer_dna
ACGTACGTACGT
>guide_rna
ACGUAUGCUAG
`;
	const entries = parseFasta(fasta);
	expect(entries).toHaveLength(3);
	expect(entries[0]).toMatchObject({
		name: "Insulin (P01308)",
		type: "protein",
		sequence: "MALWMRLLPLLALLALWGPD",
	});
	expect(entries[1]).toMatchObject({ name: "primer_dna", type: "dna", sequence: "ACGTACGTACGT" });
	expect(entries[2]).toMatchObject({ name: "guide_rna", type: "rna", sequence: "ACGUAUGCUAG" });
});

test("parseMutationScan generates wild-type, single, and double mutants with validation", () => {
	const base = [{ id: "A", type: "protein" as const, sequence: "MKTAYIAK" }];
	const ok = parseMutationScan({
		baseName: "kinase",
		chains: base,
		targetChainIndex: 0,
		spec: "K2A, T3S+Y5F",
		includeWildType: true,
	});
	expect(ok.ok).toBe(true);
	if (ok.ok) {
		expect(ok.jobs).toHaveLength(3);
		expect(ok.jobs[0].name).toBe("kinase WT");
		expect(ok.jobs[1].chains[0].sequence).toBe("MATAYIAK");
		expect(ok.jobs[2].chains[0].sequence).toBe("MKSAFIAK");
	}

	const mismatch = parseMutationScan({
		baseName: "kinase",
		chains: base,
		targetChainIndex: 0,
		spec: "A2G",
	});
	expect(mismatch.ok).toBe(false);
});

test("parseBatchCsv parses proteins with optional SMILES/CCD ligands and affinity", () => {
	const csv = `name,sequence,ligand_smiles,copies
hit1,MKTAYIAK,CC(=O)O,2
hit2,MKTAYIAK,,1
`;
	const res = parseBatchCsv(csv);
	expect(res.ok).toBe(true);
	if (res.ok) {
		expect(res.jobs).toHaveLength(2);
		expect(res.jobs[0].chains).toHaveLength(2);
		expect(res.jobs[0].chains[0]).toMatchObject({ type: "protein", copies: 2 });
		expect(res.jobs[0].chains[1]).toMatchObject({ type: "ligand", ligandFormat: "smiles", sequence: "CC(=O)O" });
		expect(res.jobs[1].chains).toHaveLength(1);
	}
});

test("exportBoltzYaml and parseBoltzYaml round-trip polymers, ligands, cyclic, PTMs, affinity and constraints", () => {
	const yaml = exportBoltzYaml({
		chains: [
			{
				id: "A",
				type: "protein",
				sequence: "MKTAYIAK",
				copies: 2,
				cyclic: true,
				modifications: [{ position: 3, ccd: "TPO" }],
			},
			{
				id: "C",
				type: "ligand",
				sequence: "ATP",
				ligandFormat: "ccd",
				predictAffinity: true,
			},
		],
		msaServer: false,
		constraints: [
			{ type: "pocket", binder: "C", contacts: [["A", 2], ["A", 5]], maxDistance: 6 },
			{ type: "bond", atom1: ["A", 1, "SG"], atom2: ["C", 1, "C1"] },
		],
	});

	expect(yaml).toContain("version: 1");
	expect(yaml).toContain('id: ["A", "B"]');
	expect(yaml).toContain("cyclic: true");
	expect(yaml).toContain('ccd: "TPO"');
	expect(yaml).toContain("affinity:");
	expect(yaml).toContain("pocket:");
	expect(yaml).toContain("bond:");

	const parsed = parseBoltzYaml(yaml);
	expect(parsed.chains).toHaveLength(2);
	expect(parsed.chains[0]).toMatchObject({
		type: "protein",
		sequence: "MKTAYIAK",
		copies: 2,
		cyclic: true,
		modifications: [{ position: 3, ccd: "TPO" }],
	});
	expect(parsed.chains[1]).toMatchObject({
		type: "ligand",
		sequence: "ATP",
		ligandFormat: "ccd",
		predictAffinity: true,
	});
	expect(parsed.constraints).toHaveLength(2);
});

test("jobsToMetricsCsv escapes fields and formats metrics", () => {
	const csv = jobsToMetricsCsv([
		{
			name: 'complex, "A"',
			status: "done",
			model: "boltz2",
			chains: 2,
			residues: 150,
			meanPlddt: 88.45,
			ptm: 0.912,
			iptm: 0.845,
			owner: "alice",
		},
	]);
	expect(csv).toContain('"complex, ""A"""');
	expect(csv).toContain("88.45");
	expect(csv).toContain("0.912");
	expect(csv).toContain("alice");
});

test("mmcifToPdb converts mmCIF atom_site rows to PDB ATOM lines", () => {
	const cif = [
		"data_test",
		"loop_",
		"_atom_site.group_PDB",
		"_atom_site.label_atom_id",
		"_atom_site.label_comp_id",
		"_atom_site.auth_asym_id",
		"_atom_site.auth_seq_id",
		"_atom_site.Cartn_x",
		"_atom_site.Cartn_y",
		"_atom_site.Cartn_z",
		"_atom_site.occupancy",
		"_atom_site.B_iso_or_equiv",
		"_atom_site.type_symbol",
		"ATOM CA ALA A 1 1.250 2.500 3.750 1.00 90.00 C",
		"ATOM N GLY A 2 4.000 5.000 6.000 1.00 85.00 N",
	].join("\n");
	const pdb = mmcifToPdb(cif);
	expect(pdb).toContain("ATOM      1  CA  ALA A   1       1.250   2.500   3.750  1.00 90.00           C");
	expect(pdb).toContain("ATOM      2  N   GLY A   2       4.000   5.000   6.000  1.00 85.00           N");
	expect(pdb.trim().endsWith("END")).toBe(true);
	expect(mmcifToPdb("data_empty\n")).toBe("");
});
