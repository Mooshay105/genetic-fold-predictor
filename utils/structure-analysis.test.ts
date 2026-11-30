import { expect, test } from "bun:test";
import { alignStructures, distance3D, kabschSuperpose } from "./structure-analysis";

function makeHelixPdb(transform?: (p: [number, number, number]) => [number, number, number]): string {
	const lines: string[] = [];
	for (let i = 0; i < 12; i++) {
		const angle = i * 1.75;
		const base: [number, number, number] = [2.3 * Math.cos(angle), 2.3 * Math.sin(angle), i * 1.5];
		const [x, y, z] = transform ? transform(base) : base;
		const serial = String(i + 1).padStart(5);
		const resSeq = String(i + 1).padStart(4);
		lines.push(
			`ATOM  ${serial}  CA  ALA A${resSeq}    ${x.toFixed(3).padStart(8)}${y.toFixed(3).padStart(8)}${z.toFixed(3).padStart(8)}  1.00 90.00           C`,
		);
	}
	lines.push("END");
	return lines.join("\n");
}

function makeHelixCif(transform?: (p: [number, number, number]) => [number, number, number]): string {
	const header = [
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
		"_atom_site.B_iso_or_equiv",
	];
	for (let i = 0; i < 12; i++) {
		const angle = i * 1.75;
		const base: [number, number, number] = [2.3 * Math.cos(angle), 2.3 * Math.sin(angle), i * 1.5];
		const [x, y, z] = transform ? transform(base) : base;
		header.push(`ATOM CA ALA A ${i + 1} ${x.toFixed(3)} ${y.toFixed(3)} ${z.toFixed(3)} 90.0`);
	}
	return header.join("\n");
}

test("distance3D computes Euclidean distance in Angstroms", () => {
	expect(distance3D([0, 0, 0], [3, 4, 0])).toBeCloseTo(5, 6);
	expect(distance3D([1, 2, 3], [1, 2, 3])).toBe(0);
});

test("kabschSuperpose recovers an exact 3D rigid-body rotation and translation", () => {
	const target: [number, number, number][] = [
		[0, 0, 0],
		[3.8, 0, 0],
		[5.2, 3.1, 1.4],
		[2.1, 5.4, 3.7],
		[-1.5, 4.2, 6.1],
		[0.8, 1.3, 8.9],
	];
	// 90 deg rotation around Z + translation (10, -5, 20)
	const mobile: [number, number, number][] = target.map(([x, y, z]) => [-y + 10, x - 5, z + 20]);

	const res = kabschSuperpose(mobile, target);
	expect(res.rmsd).toBeLessThan(1e-5);
	for (let i = 0; i < target.length; i++) {
		const [x, y, z] = mobile[i];
		const R = res.rotation;
		const t = res.translation;
		const mapped: [number, number, number] = [
			R[0][0] * x + R[0][1] * y + R[0][2] * z + t[0],
			R[1][0] * x + R[1][1] * y + R[1][2] * z + t[1],
			R[2][0] * x + R[2][1] * y + R[2][2] * z + t[2],
		];
		expect(distance3D(mapped, target[i])).toBeLessThan(1e-4);
	}
});

test("alignStructures computes near-zero RMSD and ~1.0 TM-score for rotated PDB and mmCIF structures", () => {
	const theta = 0.9;
	const c = Math.cos(theta);
	const s = Math.sin(theta);
	const rotTranslate = ([x, y, z]: [number, number, number]): [number, number, number] => [
		c * x - s * y + 12.5,
		s * x + c * y - 7.2,
		z + 4.1,
	];

	const targetPdb = makeHelixPdb();
	const mobilePdb = makeHelixPdb(rotTranslate);
	const pdbRes = alignStructures({ text: mobilePdb, format: "pdb" }, { text: targetPdb, format: "pdb" });
	expect(pdbRes.alignedCount).toBe(12);
	expect(pdbRes.rmsd).toBeLessThan(0.01);
	expect(pdbRes.tmScore).toBeGreaterThan(0.99);
	expect(pdbRes.transformedText).toContain("ATOM");

	const targetCif = makeHelixCif();
	const mobileCif = makeHelixCif(rotTranslate);
	const cifRes = alignStructures({ text: mobileCif, format: "cif" }, { text: targetCif, format: "cif" });
	expect(cifRes.alignedCount).toBe(12);
	expect(cifRes.rmsd).toBeLessThan(0.01);
	expect(cifRes.tmScore).toBeGreaterThan(0.99);
	expect(cifRes.transformedText).toContain("_atom_site.Cartn_x");
});

test("alignStructures reports non-zero RMSD when coordinates are perturbed", () => {
	const targetPdb = makeHelixPdb();
	const perturbed = makeHelixPdb(([x, y, z]) => [x + (z > 8 ? 3.5 : 0), y, z]);
	const res = alignStructures({ text: perturbed, format: "pdb" }, { text: targetPdb, format: "pdb" });
	expect(res.rmsd).toBeGreaterThan(0.5);
	expect(res.tmScore).toBeLessThan(1);
});
