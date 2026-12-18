import { afterEach, describe, expect, test } from "bun:test";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobChain } from "../../utils/fold-server-api";
import { boltzArgs } from "./boltz";
import { ESMFOLD_HF_MODEL, ESMFOLD_HF_REVISION } from "./esmfold-wrapper";
import {
	DEFAULT_ENGINE_COMMANDS,
	alphafold3Args,
	chaiArgs,
	collectChaiOutputs,
	collectEngineOutputs,
	commandForEngine,
	detectEngines,
	esmFoldArgs,
	missingEngineMessage,
	multiEngineRunner,
	openfold3Args,
	protenixArgs,
	toAlphaFold3Json,
	toChaiFasta,
	toEsmFoldFasta,
	toOpenFold3Json,
	toProtenixJson,
} from "./engines";

const dirs: string[] = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "fold-engines-test-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

function writeExecutable(dir: string, name: string, script: string): string {
	const path = join(dir, name);
	writeFileSync(path, `#!/bin/sh\n${script}\n`);
	chmodSync(path, 0o755);
	return path;
}

const chains: JobChain[] = [
	{ id: "A", type: "protein", sequence: "MKTAYIAKQRQ", modifications: [{ position: 2, ccd: "SEP" }] },
	{ id: "B", type: "dna", sequence: "ACGTACGT" },
	{ id: "C", type: "rna", sequence: "AUGCAUGC" },
	{ id: "D", type: "ligand", sequence: "ATP", ligandFormat: "ccd" },
];

describe("engine formatters and argument builders", () => {
	test("boltzArgs appends --model boltz1 only for Boltz-1", () => {
		const baseOpts = { command: "boltz", accelerator: "gpu" as const, msaServer: false, workDir: "/tmp" };
		expect(boltzArgs("in.yaml", "out", baseOpts, undefined, "boltz2")).not.toContain("--model");
		const b1 = boltzArgs("in.yaml", "out", baseOpts, undefined, "boltz1");
		expect(b1).toContain("--model");
		expect(b1).toContain("boltz1");
	});

	test("toChaiFasta and chaiArgs format typed FASTA and CLI options", () => {
		const fasta = toChaiFasta([
			{ id: "A", type: "protein", sequence: "MKTAY", copies: 2, modifications: [{ position: 2, ccd: "SEP" }] },
			{ id: "B", type: "ligand", sequence: "CCO", ligandFormat: "smiles" },
		]);
		expect(fasta).toContain(">protein|name=A_1\nM(SEP)TAY");
		expect(fasta).toContain(">protein|name=A_2\nM(SEP)TAY");
		expect(fasta).toContain(">ligand|name=B\nCCO");

		const args = chaiArgs(
			"/in.fasta",
			"/out",
			{ accelerator: "cpu", msaServer: true, msaServerUrl: "http://msa.local" },
			{ msaMode: "server", recyclingSteps: 4, diffusionSamples: 3, samplingSteps: 100, seed: 7 },
		);
		expect(args).toEqual([
			"fold",
			"--num-trunk-recycles",
			"4",
			"--num-diffn-samples",
			"3",
			"--num-diffn-timesteps",
			"100",
			"--seed",
			"7",
			"--device",
			"cpu",
			"--use-msa-server",
			"--msa-server-url",
			"http://msa.local",
			"/in.fasta",
			"/out",
		]);
	});

	test("engine arguments never enable remote MSA without a configured destination", () => {
		const remote = { msaMode: "server" as const };
		const off = { accelerator: "cpu" as const, msaServer: false };
		expect(chaiArgs("in", "out", off, remote)).not.toContain("--use-msa-server");
		expect(() => chaiArgs("in", "out", { ...off, msaServer: true }, remote)).toThrow("URL");
		expect(protenixArgs("in", "out", { msaServer: true }, remote)).toContain("false");
		expect(openfold3Args("in", "out", { msaServer: true }, remote)).toContain("--use-msa-server=False");
	});

	test("toProtenixJson and protenixArgs build Protenix JSON and CLI flags", () => {
		const parsed = JSON.parse(
			toProtenixJson("job1", chains, [{ type: "bond", atom1: ["A", 1, "SG"], atom2: ["D", 1, "C1"] }]),
		);
		expect(parsed[0].name).toBe("job1");
		expect(parsed[0].sequences[0].proteinChain.modifications).toEqual([{ ptmPosition: 2, ptmType: "CCD_SEP" }]);
		expect(parsed[0].sequences[1]).toEqual({ dnaSequence: { sequence: "ACGTACGT", count: 1 } });
		expect(parsed[0].sequences[2]).toEqual({ rnaSequence: { sequence: "AUGCAUGC", count: 1 } });
		expect(parsed[0].sequences[3]).toEqual({ ligand: { ligand: "CCD_ATP", count: 1 } });
		expect(parsed[0].covalent_bonds).toHaveLength(1);

		const args = protenixArgs("/in.json", "/out", { msaServer: false }, { msaMode: "server", recyclingSteps: 5, samplingSteps: 60, diffusionSamples: 2, seed: 9 });
		expect(args).toEqual(["pred", "-i", "/in.json", "-o", "/out", "--use_msa", "false", "--seeds", "9"]);
		expect(args).not.toContain("--cycle");
		expect(protenixArgs("/in.json", "/out", { msaServer: false }, { recyclingSteps: 3, samplingSteps: 50 })).toEqual([
			"pred", "-i", "/in.json", "-o", "/out", "--use_msa", "false",
		]);
		expect(protenixArgs("/in.json", "/out", { msaServer: false })).toEqual(["pred", "-i", "/in.json", "-o", "/out", "--use_msa", "false"]);
	});

	test("toOpenFold3Json and openfold3Args build OpenFold3 query JSON", () => {
		const parsed = JSON.parse(toOpenFold3Json("q1", chains, true, { A: "/tmp/a.a3m" }));
		expect(parsed.seeds).toBeUndefined();
		expect(parsed.queries.q1.use_msas).toBe(true);
		expect(parsed.queries.q1.chains[0].main_msa_file_paths).toEqual(["/tmp/a.a3m"]);
		expect(parsed.queries.q1.chains[3]).toEqual({ molecule_type: "ligand", chain_ids: ["D"], ccd_codes: ["ATP"] });

		expect(openfold3Args("/q.json", "/out", { msaServer: true }, { diffusionSamples: 3 })).toEqual([
			"predict",
			"--query-json",
			"/q.json",
			"--output-dir",
			"/out",
			"--use-msa-server=False",
			"--num-diffusion-samples",
			"3",
		]);
		expect(openfold3Args("/q.json", "/out", { msaServer: true }, { msaMode: "single" })).toContain("--use-msa-server=False");
	});

	test("chain IDs never collide when multi-copy and single chains are mixed", () => {
		const mixed: JobChain[] = [
			{ id: "A", type: "protein", sequence: "MKTAYIAKQRQ", copies: 2 },
			{ id: "B", type: "ligand", sequence: "ATP", ligandFormat: "ccd" },
		];
		const of3 = JSON.parse(toOpenFold3Json("q", mixed, false)).queries.q.chains.flatMap((c: { chain_ids: string[] }) => c.chain_ids);
		expect(new Set(of3).size).toBe(of3.length);
		expect(of3).toEqual(["A", "B", "C"]);
		const af3 = JSON.parse(toAlphaFold3Json("j", mixed)).sequences.map((e: Record<string, { id: string | string[] }>) => Object.values(e)[0].id).flat();
		expect(new Set(af3).size).toBe(af3.length);
	});

	test("toEsmFoldFasta and esmFoldArgs join multimers with colon linker", () => {
		const fasta = toEsmFoldFasta("job1", [
			{ id: "A", type: "protein", sequence: "MKTAY", copies: 2 },
			{ id: "B", type: "protein", sequence: "ACDEF" },
		]);
		expect(fasta).toBe(">job1\nMKTAY:MKTAY:ACDEF\n");
		expect(esmFoldArgs("/in.fa", "/out", { accelerator: "cpu" }, { recyclingSteps: 4 })).toEqual([
			"-i",
			"/in.fa",
			"-o",
			"/out",
			"--num-recycles",
			"4",
			"--cpu-only",
		]);
	});

	test("toAlphaFold3Json and alphafold3Args produce AlphaFold3 dialect JSON", () => {
		const parsed = JSON.parse(toAlphaFold3Json("af3job", chains, 11));
		expect(parsed.dialect).toBe("alphafold3");
		expect(parsed.version).toBe(1);
		expect(parsed.modelSeeds).toEqual([11]);
		expect(parsed.sequences[3]).toEqual({ ligand: { id: "D", ccdCodes: ["ATP"] } });
		expect(alphafold3Args("/in.json", "/out")).toEqual(["--json_path", "/in.json", "--output_dir", "/out"]);
	});

	test("detectEngines and commandForEngine map boltz1 and boltz2 to boltz", () => {
		expect(commandForEngine("boltz1", DEFAULT_ENGINE_COMMANDS)).toBe("boltz");
		expect(commandForEngine("chai1", DEFAULT_ENGINE_COMMANDS)).toBe("chai-lab");
		const detected = detectEngines(DEFAULT_ENGINE_COMMANDS, (cmd) => cmd === "boltz" || cmd === "esm-fold");
		expect(detected.available).toEqual(["boltz2", "boltz1", "esmfold"]);
		expect(detected.status.chai1.found).toBe(false);
		expect(missingEngineMessage("chai1", "chai-lab")).toContain("pip install chai_lab");
	});
});

describe("engine collectors and multiEngineRunner", () => {
	test("collectChaiOutputs and collectEngineOutputs parse structures and confidence files", () => {
		const dir = tempDir();
		const cif = "data_test\n_atom_site.group_PDB ATOM\n";
		writeFileSync(join(dir, "pred.model_idx_1.cif"), cif);
		writeFileSync(join(dir, "pred.model_idx_0.cif"), cif);
		const chaiModels = collectChaiOutputs(dir);
		expect(chaiModels).toHaveLength(2);
		expect(chaiModels[0].index).toBe(0);

		const dir2 = tempDir();
		writeFileSync(
			join(dir2, "sample_0_model.cif"),
			"data_s0\nloop_\n_atom_site.group_PDB\n_atom_site.label_atom_id\n_atom_site.label_comp_id\n_atom_site.auth_asym_id\n_atom_site.auth_seq_id\n_atom_site.B_iso_or_equiv\nATOM CA MET A 1 88.0\n",
		);
		writeFileSync(
			join(dir2, "sample_0_confidences_aggregated.json"),
			JSON.stringify({ ptm: 0.87, iptm: 0.82, sample_ranking_score: 0.85, avg_plddt: 88.0 }),
		);
		const generic = collectEngineOutputs(dir2);
		expect(generic).toHaveLength(1);
		expect(generic[0].confidence?.ptm).toBe(0.87);
		expect(generic[0].confidence?.confidenceScore).toBe(0.85);
	});

	test("collectEngineOutputs pairs each Protenix sample with its own summary file", () => {
		const dir = tempDir();
		const cif = "data_p\n";
		for (const n of [0, 1]) {
			writeFileSync(join(dir, `job_101_sample_${n}.cif`), cif);
			writeFileSync(join(dir, `job_101_summary_confidence_sample_${n}.json`), JSON.stringify({ ptm: 0.5 + n / 10, ranking_score: 0.6 + n / 10 }));
		}
		const models = collectEngineOutputs(dir);
		expect(models.map((m) => m.confidence?.ptm)).toEqual([0.5, 0.6]);
	});

	test("multiEngineRunner runs stubbed chai1, esmfold, and boltz1 scripts without spawning real models", async () => {
		const dir = tempDir();
		const fakeBoltz = writeExecutable(
			dir,
			"fake-boltz",
			'if [ "$1" = "--version" ]; then echo "boltz 2.0"; exit 0; fi\nout=""\nwhile [ $# -gt 0 ]; do if [ "$1" = "--out_dir" ]; then out="$2"; shift; fi; shift; done\nmkdir -p "$out"\necho "data_boltz1" > "$out/job_model_0.cif"',
		);
		const fakeChai = writeExecutable(
			dir,
			"fake-chai",
			'if [ "$1" = "--version" ]; then echo "chai 0.6"; exit 0; fi\nout=""\nfor arg in "$@"; do out="$arg"; done\nmkdir -p "$out"\necho "data_chai" > "$out/pred.model_idx_0.cif"',
		);
		const fakeEsm = writeExecutable(
			dir,
			"fake-esm",
			'if [ "$1" = "--version" ]; then echo "esmfold 1.0"; exit 0; fi\nout=""\nwhile [ $# -gt 0 ]; do if [ "$1" = "-o" ]; then out="$2"; shift; fi; shift; done\nmkdir -p "$out"\nprintf "ATOM      1  CA  MET A   1       1.000   2.000   3.000  1.00 91.00           C  \\nEND\\n" > "$out/j1.pdb"',
		);

		const runner = multiEngineRunner({
			prepareWeights: async () => dir,
			commands: {
				...DEFAULT_ENGINE_COMMANDS,
				boltz: fakeBoltz,
				chai1: fakeChai,
				esmfold: fakeEsm,
			},
			accelerator: "cpu",
			msaServer: false,
			workDir: join(dir, "work"),
		});

		const proteinOnly: JobChain[] = [{ id: "A", type: "protein", sequence: "MKTAYIAKQRQ" }];

		const b1 = await runner("b1", proteinOnly, new AbortController().signal, { model: "boltz1" });
		expect(typeof b1 !== "string" && b1.text.trim()).toBe("data_boltz1");

		const c1 = await runner("c1", proteinOnly, new AbortController().signal, { model: "chai1" });
		expect(typeof c1 !== "string" && c1.text.trim()).toBe("data_chai");
		expect(typeof c1 !== "string" && c1.format).toBe("cif");

		const esm = await runner("e1", proteinOnly, new AbortController().signal, { model: "esmfold" });
		expect(typeof esm !== "string" && esm.format).toBe("pdb");
		expect(typeof esm !== "string" && esm.confidence?.complexPlddt).toBe(91);
		expect(esm).not.toHaveProperty("modelRevision");

		const hfEsm = writeExecutable(dir, "esmfold-hf", readFileSync(fakeEsm, "utf8").split("\n").slice(1).join("\n"));
		const pinned = await multiEngineRunner({
			commands: { ...DEFAULT_ENGINE_COMMANDS, esmfold: hfEsm }, accelerator: "cpu", msaServer: false, workDir: join(dir, "work"),
		})("e3", proteinOnly, new AbortController().signal, { model: "esmfold" });
		expect(pinned).toMatchObject({ modelRevision: `${ESMFOLD_HF_MODEL}@${ESMFOLD_HF_REVISION}` });

		await expect(
			runner("e2", [{ id: "A", type: "dna", sequence: "ACGTACGT" }], new AbortController().signal, { model: "esmfold" }),
		).rejects.toThrow("only supports protein");
	});
});

test("Protenix rejects v2 and unidentifiable installations before execution", async () => {
	const dir = tempDir();
	for (const version of ["protenix, version 2.0.0", "unknown"]) {
		const protenix = writeExecutable(dir, "protenix", `echo "${version}"`);
		const run = multiEngineRunner({
			commands: { ...DEFAULT_ENGINE_COMMANDS, protenix }, workDir: dir, accelerator: "cpu", msaServer: false,
		});
		await expect(run("test", [chains[0]], new AbortController().signal, { model: "protenix" })).rejects.toThrow("Only Protenix v1");
	}
});

test("Protenix accepts the v1 CLI version and records it", async () => {
	const dir = tempDir();
	const protenix = writeExecutable(dir, "protenix", 'if [ "$1" = "--version" ]; then echo "protenix, version 1.1.0"; exit 0; fi\necho "data_test" > "$5/model_0.cif"');
	const run = multiEngineRunner({
		commands: { ...DEFAULT_ENGINE_COMMANDS, protenix }, workDir: dir, accelerator: "cpu", msaServer: false,
	});
	const result = await run("test", [chains[0]], new AbortController().signal, { model: "protenix" });
	expect(result).toMatchObject({ engineVersion: "protenix, version 1.1.0" });
});

test("a failed engine run keeps the end of its output in the job's error", async () => {
	const dir = tempDir();
	const chai = writeExecutable(dir, "fake-chai", 'if [ "$1" = "--version" ]; then echo "chai 0.6"; exit 0; fi\necho "loading weights" >&2\necho "CUDA out of memory" >&2\nexit 2');
	const output: string[] = [];
	const run = multiEngineRunner({
		commands: { ...DEFAULT_ENGINE_COMMANDS, chai1: chai }, workDir: join(dir, "work"), accelerator: "cpu", msaServer: false,
		onOutput: (id, chunk) => output.push(`${id}:${chunk}`),
	});
	await expect(run("fail1", [chains[0]], new AbortController().signal, { model: "chai1" })).rejects.toThrow(
		"Chai-1 exited with code 2. loading weights\nCUDA out of memory",
	);
	expect(output.join("")).toContain("fail1:loading weights");
});

test("engine setup errors reject cleanly so JobQueue fails the job and frees the worker slot", async () => {
	const dir = tempDir();
	const blockedWorkDir = join(dir, "not-a-dir");
	writeFileSync(blockedWorkDir, "file");
	const run = multiEngineRunner({
		commands: DEFAULT_ENGINE_COMMANDS,
		workDir: blockedWorkDir,
		accelerator: "cpu",
		msaServer: false,
	});
	const { JobStore } = await import("./store");
	const { JobQueue } = await import("./queue");
	const { testClearance, testProvider } = await import("./screening-fixture");
	const store = new JobStore(join(dir, "store"));
	const queue = new JobQueue(store, run, () => {}, { requiredProvider: testProvider.name });
	const job = store.create("blocked", [chains[0]], { ...testClearance, model: "chai1" });
	queue.wake();
	await queue.idle();
	expect(store.get(job.id)?.status).toBe("failed");
	expect(queue.runningId()).toBeUndefined();
});
