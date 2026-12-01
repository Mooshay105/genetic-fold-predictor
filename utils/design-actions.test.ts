import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mmcifToPdb, parseMpnnFasta } from "./bio-formats";
import { runProteinMpnn, runRfd4Proteina, runRfdiffusion } from "./design-actions";

const realFetch = globalThis.fetch;
const realKey = process.env.NVIDIA_API_KEY;
const realError = console.error;

beforeEach(() => {
	process.env.NVIDIA_API_KEY = "test-key";
	console.error = () => {};
});

afterEach(() => {
	globalThis.fetch = realFetch;
	console.error = realError;
	if (realKey === undefined) delete process.env.NVIDIA_API_KEY;
	else process.env.NVIDIA_API_KEY = realKey;
});

function stubFetch(responses: Response[]) {
	const calls: { url: string; init?: RequestInit }[] = [];
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		calls.push({ url, init });
		const next = responses.shift();
		if (!next) throw new Error("unexpected fetch");
		return next;
	}) as unknown as typeof fetch;
	return calls;
}

describe("bio-formats design helpers", () => {
	test("parseMpnnFasta extracts names, sequences, scores and sequence recovery", () => {
		const mfasta = [
			">sample_0, score=1.2345, seq_recovery=0.85",
			"EVQLVESGGGLV",
			">sample_1, score=1.45, seq_recovery=0.72",
			"QVQLVQSGAEVK",
		].join("\n");
		expect(parseMpnnFasta(mfasta)).toEqual([
			{ name: "sample_0", sequence: "EVQLVESGGGLV", score: 1.2345, seqRecovery: 0.85 },
			{ name: "sample_1", sequence: "QVQLVQSGAEVK", score: 1.45, seqRecovery: 0.72 },
		]);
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
});

describe("design actions", () => {
	test("runRfdiffusion validates inputs and returns generated backbone PDB", async () => {
		const calls = stubFetch([
			new Response(JSON.stringify({ output_pdb: "ATOM      1  CA  ALA A   1\nEND\n", confidence_score: 0.88 })),
		]);
		const res = await runRfdiffusion({ contigs: "80-120", hotspotRes: ["A50"], diffusionSteps: 40 });
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.structure.format).toBe("pdb");
			expect(res.structure.text).toContain("ATOM");
			expect(res.confidenceScore).toBe(0.88);
		}
		expect(calls[0].url).toContain("ipd/rfdiffusion/generate");
		expect(JSON.parse(calls[0].init?.body as string)).toEqual({
			contigs: "80-120",
			diffusion_steps: 40,
			hotspot_res: ["A50"],
		});

		expect(await runRfdiffusion({ contigs: "" })).toMatchObject({ ok: false, status: 400 });
		expect(await runRfdiffusion({ contigs: "80-120", diffusionSteps: 5 })).toMatchObject({ ok: false, status: 400 });
	});

	test("runProteinMpnn designs sequences from backbone PDB", async () => {
		const calls = stubFetch([
			new Response(
				JSON.stringify({
					mfasta: ">sample_0, score=1.1, seq_recovery=0.8\nMKTAYIAKQRQ\n",
					scores: [{ score: 1.1, seq_recovery: 0.8 }],
				}),
			),
		]);
		const res = await runProteinMpnn({
			inputPdb: "ATOM 1 CA ALA A 1\nEND\n",
			numSeqPerTarget: 2,
			samplingTemp: 0.2,
			useSolubleModel: true,
		});
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.sequences).toHaveLength(1);
			expect(res.sequences[0].sequence).toBe("MKTAYIAKQRQ");
			expect(res.sequences[0].score).toBe(1.1);
		}
		expect(calls[0].url).toContain("ipd/proteinmpnn/predict");
		expect(JSON.parse(calls[0].init?.body as string)).toMatchObject({
			num_seq_per_target: 2,
			sampling_temp: [0.2],
			use_soluble_model: true,
		});

		expect(await runProteinMpnn({ inputPdb: "" })).toMatchObject({ ok: false, status: 400 });
		expect(await runProteinMpnn({ inputPdb: "ATOM", numSeqPerTarget: 99 })).toMatchObject({ ok: false, status: 400 });
	});

	test("runRfd4Proteina co-generates structure and sequence", async () => {
		const calls = stubFetch([
			new Response(
				JSON.stringify({
					task: "generation",
					outputs: [
						{
							design_id: "d1",
							sequence: "MKTAYIAKQRQ",
							structure: "data_d1\n_atom_site.id\n",
							aggregated_metrics: { ligand_interface: 0.9 },
						},
					],
					warnings: ["test warning"],
				}),
			),
		]);
		const res = await runRfd4Proteina({ task: "generation", contigs: "100", numReplicates: 2 });
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.designs).toHaveLength(1);
			expect(res.designs[0].designId).toBe("d1");
			expect(res.designs[0].structure?.format).toBe("cif");
			expect(res.warnings).toEqual(["test warning"]);
		}
		expect(calls[0].url).toContain("ipd/rfd4-proteina/generative");
		expect(await runRfd4Proteina({ task: "bad" as "generation" })).toMatchObject({ ok: false, status: 400 });
	});

	test("returns 401 when NVIDIA_API_KEY is missing", async () => {
		delete process.env.NVIDIA_API_KEY;
		expect(await runRfdiffusion({ contigs: "80-100" })).toMatchObject({ ok: false, status: 401 });
		expect(await runProteinMpnn({ inputPdb: "ATOM" })).toMatchObject({ ok: false, status: 401 });
		expect(await runRfd4Proteina({ task: "generation" })).toMatchObject({ ok: false, status: 401 });
	});
});
