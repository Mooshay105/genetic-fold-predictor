import { afterEach, beforeEach, expect, test } from "bun:test";
import { predictStructure } from "./actions";
import { PredictionInput } from "./types";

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

const protein: PredictionInput = {
	type: "protein",
	sequence: "MGREEPLNHV",
	id: "A",
	msa: { main_db: { csv: { alignment: "key,sequence\n-1,MGREEPLNHV", format: "csv" } } },
	output_format: "pdb",
};

const dna: PredictionInput = {
	type: "dna",
	sequence: "ACGT",
	id: "B",
	output_format: "pdb",
};

type Call = { url: string; init?: RequestInit };

function stubFetch(responses: Response[]) {
	const calls: Call[] = [];
	globalThis.fetch = (async (url: string, init?: RequestInit) => {
		calls.push({ url, init });
		const next = responses.shift();
		if (!next) throw new Error("unexpected fetch");
		return next;
	}) as unknown as typeof fetch;
	return calls;
}

test("sends polymers to Boltz-2 and returns the mmCIF structure, models, confidence and provenance", async () => {
	const calls = stubFetch([
		new Response(JSON.stringify({ structures: [{ structure: "data_model", format: "mmcif" }], confidence_scores: [0.9] })),
	]);

	const result = await predictStructure("boltz2", [protein, dna]);

	expect(result.ok).toBe(true);
	if (result.ok) {
		expect(result.structure).toEqual({ text: "data_model", format: "cif" });
		expect(result.models).toHaveLength(1);
		expect(result.confidence?.confidenceScore).toBe(0.9);
		expect(result.provenance?.model).toBe("boltz2");
		expect(result.provenance?.backend).toBe("nvidia-cloud");
	}
	expect(calls[0].url).toContain("mit/boltz2/predict");
	const body = JSON.parse(calls[0].init?.body as string);
	expect(body.output_format).toBe("mmcif");
	expect(body.polymers).toEqual([
		{ id: "A", molecule_type: "protein", sequence: "MGREEPLNHV", msa: protein.msa },
		{ id: "B", molecule_type: "dna", sequence: "ACGT" },
	]);
});

test("sends ligands, affinity, cyclic, modifications, constraints and inference options to Boltz-2", async () => {
	const calls = stubFetch([
		new Response(
			JSON.stringify({
				structures: [
					{ structure: "data_m0", format: "mmcif" },
					{ structure: "data_m1", format: "mmcif" },
				],
				confidence_scores: [0.92, 0.84],
				affinities: { B: { affinity_pred_value: -1.4, affinity_probability_binary: 0.87 } },
			}),
		),
	]);
	const ligand: PredictionInput = {
		type: "ligand",
		id: "B",
		sequence: "ATP",
		ligandFormat: "ccd",
		predictAffinity: true,
		output_format: "pdb",
	};
	const cyclicProt: PredictionInput = {
		...protein,
		cyclic: true,
		modifications: [{ position: 2, ccd: "SEP" }],
	};

	const result = await predictStructure(
		"boltz2",
		[cyclicProt, ligand],
		{ recyclingSteps: 9, samplingSteps: 80, diffusionSamples: 2, stepScale: 1.5, usePotentials: true, seed: 7 },
		[{ type: "pocket", binder: "B", contacts: [["A", 5]], maxDistance: 6 }],
	);

	expect(result.ok).toBe(true);
	if (result.ok) {
		expect(result.models).toHaveLength(2);
		expect(result.confidence?.affinity?.predValue).toBe(-1.4);
		expect(result.confidence?.affinity?.probabilityBinary).toBe(0.87);
	}
	const body = JSON.parse(calls[0].init?.body as string);
	expect(body.polymers[0]).toMatchObject({ id: "A", cyclic: true, modifications: [{ position: 2, ccd: "SEP" }] });
	expect(body.ligands).toEqual([{ id: "B", ccd: "ATP", predict_affinity: true }]);
	expect(body.constraints).toEqual([{ constraint_type: "pocket", binder: "B", contacts: [{ id: "A", residue_index: 5 }], max_distance: 6 }]);
	expect(body.recycling_steps).toBe(6);
	expect(body.sampling_steps).toBe(80);
	expect(body.diffusion_samples).toBe(2);
	expect(body.step_scale).toBe(1.5);
	expect(body.without_potentials).toBe(false);
	expect(body).not.toHaveProperty("use_potentials");
	expect(body).not.toHaveProperty("seed");
});

test("sends molecules to OpenFold3 and returns the PDB structure", async () => {
	const calls = stubFetch([
		new Response(JSON.stringify({ outputs: [{ structures_with_scores: [{ structure: "ATOM 1 N MET A 1", ptm: 0.88 }] }] })),
	]);

	const result = await predictStructure("openfold3", [protein]);

	expect(result.ok).toBe(true);
	if (result.ok) {
		expect(result.structure).toEqual({ text: "ATOM 1 N MET A 1", format: "pdb" });
		expect(result.confidence?.ptm).toBe(0.88);
		expect(result.provenance?.model).toBe("openfold3");
	}
	expect(calls[0].url).toContain("openfold3/predict");
	const body = JSON.parse(calls[0].init?.body as string);
	expect(body.inputs[0].molecules).toEqual([protein]);
	expect(body.inputs[0].output_format).toBe("pdb");
});

test("polls the NVCF status endpoint while the job is queued", async () => {
	const calls = stubFetch([
		new Response(null, { status: 202, headers: { "nvcf-reqid": "job-1" } }),
		new Response(null, { status: 202, headers: { "nvcf-reqid": "job-1" } }),
		new Response(JSON.stringify({ structures: [{ structure: "data_model" }] })),
	]);

	const result = await predictStructure("boltz2", [protein]);

	expect(result.ok).toBe(true);
	expect(calls.map((call) => call.url.endsWith("/status/job-1"))).toEqual([false, true, true]);
});

test("returns the status and API detail when the service fails", async () => {
	stubFetch([new Response(JSON.stringify({ detail: [{ msg: "Invalid sequence" }] }), { status: 422 })]);

	const result = await predictStructure("boltz2", [protein]);

	expect(result.ok).toBe(false);
	if (!result.ok) {
		expect(result.status).toBe(422);
		expect(result.message).toContain("Invalid sequence");
	}
});

test("drops the Python traceback from the message shown to the user", async () => {
	stubFetch([
		new Response(
			JSON.stringify({
				detail: "Error processing request: RuntimeError: Prediction failed\nTraceback (most recent call last):\n  File \"/usr/x.py\", line 1",
			}),
			{ status: 422 },
		),
	]);

	const result = await predictStructure("boltz2", [protein]);

	expect(result.ok).toBe(false);
	if (!result.ok) {
		expect(result.message).toContain("RuntimeError: Prediction failed");
		expect(result.message).not.toContain("Traceback");
	}
});

test("fails without calling the API when no key is set", async () => {
	delete process.env.NVIDIA_API_KEY;
	const calls = stubFetch([]);

	const result = await predictStructure("boltz2", [protein]);

	expect(calls).toHaveLength(0);
	expect(result).toMatchObject({ ok: false, status: 401 });
});

test("rejects an unknown model", async () => {
	const calls = stubFetch([]);

	const result = await predictStructure("alphafold" as "boltz2", [protein]);

	expect(calls).toHaveLength(0);
	expect(result).toMatchObject({ ok: false, status: 400 });
});

test("reports a response without a structure", async () => {
	stubFetch([new Response(JSON.stringify({ structures: [] }))]);

	const result = await predictStructure("boltz2", [protein]);

	expect(result).toMatchObject({ ok: false });
});

test("sends RNA chains to Boltz-2 without an MSA", async () => {
	const calls = stubFetch([new Response(JSON.stringify({ structures: [{ structure: "data_model" }] }))]);
	const rna: PredictionInput = { type: "rna", sequence: "ACGU", id: "C", output_format: "pdb" };

	await predictStructure("boltz2", [rna]);

	expect(JSON.parse(calls[0].init?.body as string).polymers).toEqual([{ id: "A", molecule_type: "rna", sequence: "ACGU" }]);
});

test("reports a network failure as status 0", async () => {
	globalThis.fetch = (async () => {
		throw new TypeError("fetch failed");
	}) as unknown as typeof fetch;

	const result = await predictStructure("boltz2", [protein]);

	expect(result).toEqual({ ok: false, status: 0, message: "Could not reach the NVIDIA API." });
});

test("stops polling when NVIDIA sends 202 without a request ID", async () => {
	const calls = stubFetch([new Response(null, { status: 202 })]);

	const result = await predictStructure("boltz2", [protein]);

	expect(calls).toHaveLength(1);
	expect(result).toMatchObject({ ok: false, status: 202 });
});

test("gives up with 504 once the deadline passes", async () => {
	const realNow = Date.now;
	let now = 1_000_000;
	Date.now = () => now;
	try {
		let calls = 0;
		globalThis.fetch = (async () => {
			calls++;
			now += 281_000;
			return new Response(null, { status: 202, headers: { "nvcf-reqid": "slow" } });
		}) as unknown as typeof fetch;

		const result = await predictStructure("boltz2", [protein]);

		expect(calls).toBe(1);
		expect(result).toMatchObject({ ok: false, status: 504 });
	} finally {
		Date.now = realNow;
	}
});

test("stops polling with 504 when another poll window would pass the deadline", async () => {
	const realNow = Date.now;
	let now = 1_000_000;
	Date.now = () => now;
	try {
		let calls = 0;
		globalThis.fetch = (async () => {
			calls++;
			now += 60_000;
			return new Response(null, { status: 202, headers: { "nvcf-reqid": "slow" } });
		}) as unknown as typeof fetch;

		const result = await predictStructure("boltz2", [protein]);

		expect(calls).toBe(4);
		expect(result).toMatchObject({ ok: false, status: 504 });

		now = 1_000_000;
		calls = 0;
		globalThis.fetch = (async () => {
			calls++;
			if (calls === 1) {
				now += 220_000;
				return new Response(null, { status: 202, headers: { "nvcf-reqid": "edge" } });
			}
			return new Response(JSON.stringify({ structures: [{ structure: "data_model" }] }));
		}) as unknown as typeof fetch;

		const allowed = await predictStructure("boltz2", [protein]);

		expect(calls).toBe(2);
		expect(allowed.ok).toBe(true);

		now = 1_000_000;
		calls = 0;
		globalThis.fetch = (async () => {
			calls++;
			now += 220_001;
			return new Response(null, { status: 202, headers: { "nvcf-reqid": "past" } });
		}) as unknown as typeof fetch;

		const stopped = await predictStructure("boltz2", [protein]);

		expect(calls).toBe(1);
		expect(stopped).toMatchObject({ ok: false, status: 504 });
	} finally {
		Date.now = realNow;
	}
});

test("reads every shape of error detail NVIDIA sends", async () => {
	const cases: [string, string][] = [
		[JSON.stringify({ detail: ["first", { msg: "second" }, { code: 3 }] }), 'first; second; {"code":3}'],
		[JSON.stringify({ detail: { reason: "bad" } }), '{"reason":"bad"}'],
		[JSON.stringify({ message: "from message" }), "from message"],
		[JSON.stringify({ title: "from title" }), "from title"],
		["  plain text body  ", "plain text body"],
	];
	for (const [body, expected] of cases) {
		stubFetch([new Response(body, { status: 422 })]);
		const result = await predictStructure("boltz2", [protein]);
		expect(result.ok).toBe(false);
		if (!result.ok) expect(result.message).toContain(expected);
	}
});

test("shortens long details and explains unknown statuses", async () => {
	stubFetch([new Response(JSON.stringify({ detail: "x".repeat(500) }), { status: 418 })]);

	const result = await predictStructure("boltz2", [protein]);

	expect(result.ok).toBe(false);
	if (!result.ok) {
		expect(result.message).toStartWith("The model returned HTTP 418.");
		expect(result.message).toContain(`${"x".repeat(197)}...`);
		expect(result.message).not.toContain("x".repeat(198));
	}
});

test("does not repeat a detail that the friendly message already says", async () => {
	stubFetch([new Response("", { status: 429 })]);

	const result = await predictStructure("openfold3", [protein]);

	expect(result).toEqual({
		ok: false,
		status: 429,
		message: "Too many requests to NVIDIA right now. Wait a moment and try again.",
	});
});

test("reports an OpenFold3 response with an empty structure", async () => {
	stubFetch([new Response(JSON.stringify({ outputs: [{ structures_with_scores: [{ structure: "" }] }] }))]);

	const result = await predictStructure("openfold3", [protein]);

	expect(result).toMatchObject({ ok: false, status: 200 });
});

test("rejects non-array or malformed prediction inputs without calling NVIDIA", async () => {
	const calls = stubFetch([]);

	for (const bad of [null, undefined, "MGREE", {}, []]) {
		const result = await predictStructure("boltz2", bad as unknown as PredictionInput[]);
		expect(result).toMatchObject({ ok: false, status: 400 });
	}
	expect(calls).toHaveLength(0);
});

test("rebuilds inputs so caller-supplied msa and extra fields do not reach NVIDIA", async () => {
	const calls = stubFetch([
		new Response(JSON.stringify({ structures: [{ structure: "data_model" }] })),
		new Response(JSON.stringify({ outputs: [{ structures_with_scores: [{ structure: "ATOM 1" }] }] })),
	]);
	const forgedProtein = {
		type: "protein",
		sequence: "MGREE",
		id: "A",
		msa: { main_db: { csv: { alignment: "injected", format: "csv" } } },
		output_format: "pdb",
		extra: "drop-me",
	} as unknown as PredictionInput;
	const forgedDna = {
		type: "dna",
		sequence: "ACGT",
		id: "B",
		msa: { main_db: { csv: { alignment: "injected", format: "csv" } } },
		output_format: "pdb",
		extra: "drop-me",
	} as unknown as PredictionInput;

	const boltz = await predictStructure("boltz2", [forgedProtein, forgedDna]);
	const openfold = await predictStructure("openfold3", [forgedProtein, forgedDna]);

	expect(boltz.ok).toBe(true);
	expect(openfold.ok).toBe(true);
	const boltzBody = JSON.parse(calls[0].init?.body as string);
	expect(boltzBody.polymers).toEqual([
		{
			id: "A",
			molecule_type: "protein",
			sequence: "MGREE",
			msa: { main_db: { csv: { alignment: "key,sequence\n-1,MGREE", format: "csv" } } },
		},
		{ id: "B", molecule_type: "dna", sequence: "ACGT" },
	]);
	const openfoldBody = JSON.parse(calls[1].init?.body as string);
	expect(openfoldBody.inputs[0].molecules).toEqual([
		{
			type: "protein",
			sequence: "MGREE",
			id: "A",
			msa: { main_db: { csv: { alignment: "key,sequence\n-1,MGREE", format: "csv" } } },
			output_format: "pdb",
		},
		{ type: "dna", sequence: "ACGT", id: "B", output_format: "pdb" },
	]);
});

test("rejects inputs that exceed NVIDIA API limits, are too short, or have invalid residues", async () => {
	const calls = stubFetch([]);
	const tooMany = Array.from({ length: 13 }, (_, i) => ({
		type: "protein" as const,
		sequence: "MGREE",
		id: String.fromCharCode(65 + i),
		output_format: "pdb" as const,
	}));
	const tooLong: PredictionInput[] = [{ type: "protein", sequence: "A".repeat(4097), id: "A", output_format: "pdb" }];
	const tooShort: PredictionInput[] = [{ type: "protein", sequence: "M", id: "A", output_format: "pdb" }];
	const badResidues: PredictionInput[] = [{ type: "dna", sequence: "ACGU", id: "A", output_format: "pdb" }];

	expect(await predictStructure("boltz2", tooMany)).toMatchObject({ ok: false, status: 400 });
	expect(await predictStructure("boltz2", tooLong)).toMatchObject({ ok: false, status: 400 });
	expect(await predictStructure("boltz2", tooShort)).toMatchObject({ ok: false, status: 400 });
	expect(await predictStructure("openfold3", badResidues)).toMatchObject({ ok: false, status: 400 });
	expect(calls).toHaveLength(0);
});

test("uses NVIDIA BioNeMo MSA Search when msaMode is nvidia and caches identical sequences", async () => {
	const calls = stubFetch([
		new Response(
			JSON.stringify({
				alignments: {
					uniref30_2302: { a3m: { alignment: ">1\nMGREEPLNHV\n>2\nMGREEPLNHI\n", format: "a3m" } },
				},
			}),
		),
		new Response(JSON.stringify({ structures: [{ structure: "data_model", format: "mmcif" }], confidence_scores: [0.95] })),
	]);
	const chainB: PredictionInput = { type: "protein", sequence: "MGREEPLNHV", id: "B", output_format: "pdb" };

	const result = await predictStructure("boltz2", [protein, chainB], { msaMode: "nvidia" });

	expect(result.ok).toBe(true);
	if (result.ok) {
		expect(result.provenance?.msaMode).toBe("nvidia");
	}
	expect(calls).toHaveLength(2);
	expect(calls[0].url).toContain("colabfold/msa-search/predict");
	expect(calls[1].url).toContain("mit/boltz2/predict");
	const body = JSON.parse(calls[1].init?.body as string);
	expect(body.polymers[0].msa).toEqual({
		uniref30_2302: { a3m: { alignment: ">1\nMGREEPLNHV\n>2\nMGREEPLNHI\n", format: "a3m" } },
	});
});

test("caps NVIDIA MSA Search alignments to 3 databases for OpenFold3", async () => {
	const calls = stubFetch([
		new Response(
			JSON.stringify({
				alignments: {
					pdb70_220313: { a3m: { alignment: ">1\nMGREEPLNHV\n", format: "a3m" } },
					uniref30_2302: { a3m: { alignment: ">1\nMGREEPLNHV\n", format: "a3m" } },
					colabfold_envdb_202108: { a3m: { alignment: ">1\nMGREEPLNHV\n", format: "a3m" } },
					small_bfd: { a3m: { alignment: ">1\nMGREEPLNHV\n", format: "a3m" } },
				},
			}),
		),
		new Response(JSON.stringify({ outputs: [{ structures_with_scores: [{ structure: "ATOM 1 N MET A 1", ptm: 0.9 }] }] })),
	]);

	const result = await predictStructure("openfold3", [protein], { msaMode: "nvidia" });

	expect(result.ok).toBe(true);
	const openfoldBody = JSON.parse(calls[1].init?.body as string);
	const msaKeys = Object.keys(openfoldBody.inputs[0].molecules[0].msa);
	expect(msaKeys).toHaveLength(3);
	expect(msaKeys).toContain("uniref30_2302");
	expect(msaKeys).toContain("colabfold_envdb_202108");
	expect(msaKeys).toContain("small_bfd");
	expect(msaKeys).not.toContain("pdb70_220313");
});

test("rejects local-only models without calling NVIDIA", async () => {
	const calls = stubFetch([]);
	expect(await predictStructure("chai1", [protein])).toMatchObject({ ok: false, status: 400 });
	expect(await predictStructure("esmfold", [protein])).toMatchObject({ ok: false, status: 400 });
	expect(calls).toHaveLength(0);
});
