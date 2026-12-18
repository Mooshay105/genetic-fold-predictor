import { expect, test } from "bun:test";
import {
	Job,
	MAX_JOB_CHAINS,
	MAX_JOB_NAME_LENGTH,
	describeJob,
	jobResidues,
	msaHost,
	parseServerLink,
	readChains,
	readConstraints,
	readModel,
	readName,
	readOptions,
	readTemplates,
	screeningInputProblem,
	serverLink,
	toJobChains,
	toServerOptions,
	wantsMsaServer,
} from "./fold-server-api";

function job(overrides: Partial<Job>): Job {
	return {
		id: "j1",
		name: "job",
		status: "queued",
		chains: [{ id: "A", type: "protein", sequence: "MGREE" }],
		createdAt: "2026-11-29T00:00:00.000Z",
		updatedAt: "2026-11-29T00:00:00.000Z",
		...overrides,
	};
}

test("screening compatibility checks every polymer and leaves legacy servers to enforce their policy", () => {
	const mixed = [{ type: "dna" }, { type: "ligand" }, { type: "protein" }] as const;
	expect(screeningInputProblem(undefined, mixed)).toBeNull();
	expect(screeningInputProblem(["dna"], mixed)).toContain("protein");
	expect(screeningInputProblem(["dna", "protein"], mixed)).toBeNull();
	expect(screeningInputProblem(["dna"], [{ type: "rna" }])).toContain("RNA");
	expect(screeningInputProblem([], [{ type: "dna" }])).toContain("DNA");
	expect(screeningInputProblem([], [{ type: "ligand" }])).toBeNull();
});

test("reads the link the server prints", () => {
	expect(parseServerLink(" http://localhost:8765/?token=abc ")).toEqual({
		ok: true,
		connection: { url: "http://localhost:8765", token: "abc" },
	});
	expect(parseServerLink("https://fold.example.ts.net/sub/#token=xyz")).toEqual({
		ok: true,
		connection: { url: "https://fold.example.ts.net/sub", token: "xyz" },
	});
});

test("round-trips links built by serverLink", () => {
	const parsed = parseServerLink(serverLink("https://fold.example.com/", "a+b/c"));
	expect(parsed).toEqual({ ok: true, connection: { url: "https://fold.example.com", token: "a+b/c" } });
});

test("refuses links browsers would block or that lack a token", () => {
	expect(parseServerLink("http://192.168.1.20:8765/?token=abc").ok).toBe(false);
	expect(parseServerLink("http://localhost:8765/").ok).toBe(false);
	expect(parseServerLink("ftp://localhost/?token=a").ok).toBe(false);
	expect(parseServerLink("not a link").ok).toBe(false);
});

test("validates chains from a request body", () => {
	expect(readChains([{ id: "A", type: "protein", sequence: "MGRE", extra: 1 }])).toEqual({
		ok: true,
		chains: [{ id: "A", type: "protein", sequence: "MGRE" }],
	});
	expect(readChains([{ id: "A", type: "protein", sequence: "MG" }, { id: "A", type: "dna", sequence: "AC" }]).ok).toBe(false);
	expect(readChains([{ id: "AB", type: "protein", sequence: "MG" }]).ok).toBe(false);
	expect(readChains([{ id: "A", type: "rna", sequence: "ACGU" }]).ok).toBe(true);
	expect(readChains([{ id: "A", type: "rna", sequence: "ACGT" }]).ok).toBe(false);
	expect(readChains([{ id: "A", type: "lipid", sequence: "AC" }]).ok).toBe(false);
	expect(readChains("nope").ok).toBe(false);
});

test("accepts IPv6 localhost and strips trailing slashes from the path", () => {
	expect(parseServerLink("http://[::1]:8765/?token=t")).toEqual({ ok: true, connection: { url: "http://[::1]:8765", token: "t" } });
	expect(parseServerLink("http://127.0.0.1:8765///?token=t")).toEqual({
		ok: true,
		connection: { url: "http://127.0.0.1:8765", token: "t" },
	});
	expect(parseServerLink("https://host.example/?token=")).toMatchObject({ ok: false });
});

test("builds links with an encoded token in the fragment and no doubled slash", () => {
	expect(serverLink("http://localhost:8765///", "a b&c")).toBe("http://localhost:8765/#token=a%20b%26c");
});

test("describes every job status", () => {
	expect(describeJob(job({ status: "queued", position: 0 }))).toBe("Queued, next up");
	expect(describeJob(job({ status: "queued" }))).toBe("Queued, next up");
	expect(describeJob(job({ status: "queued", position: 2 }))).toBe("Queued, #3 in line");
	expect(describeJob(job({ status: "running" }))).toBe("Predicting...");
	expect(describeJob(job({ status: "done" }))).toBe("Done");
	expect(describeJob(job({ status: "failed", error: "boom" }))).toBe("Failed");
});

test("counts residues across all chains", () => {
	expect(jobResidues(job({}))).toBe(5);
	expect(jobResidues(job({ chains: [{ id: "A", type: "dna", sequence: "ACGT" }, { id: "B", type: "rna", sequence: "ACGU" }] }))).toBe(8);
	expect(jobResidues(job({ chains: [] }))).toBe(0);
});

test("validates job names", () => {
	expect(readName("  insulin  ")).toBe("insulin");
	expect(readName("x".repeat(MAX_JOB_NAME_LENGTH))).toHaveLength(MAX_JOB_NAME_LENGTH);
	expect(readName("x".repeat(MAX_JOB_NAME_LENGTH + 1))).toBeNull();
	expect(readName("   ")).toBeNull();
	expect(readName(42)).toBeNull();
	expect(readName(undefined)).toBeNull();
});

test("caps chain count and rejects short or malformed chains", () => {
	const many = Array.from({ length: MAX_JOB_CHAINS + 1 }, (_, i) => ({
		id: String.fromCharCode(i < 26 ? 65 + i : 71 + i),
		type: "protein",
		sequence: "MG",
	}));
	expect(readChains(many)).toMatchObject({ ok: false, message: expect.stringContaining(`${MAX_JOB_CHAINS}`) });
	expect(readChains(many.slice(0, MAX_JOB_CHAINS)).ok).toBe(true);
	expect(readChains([{ id: "A", type: "protein", sequence: "M" }])).toMatchObject({ ok: false, message: expect.stringContaining("at least") });
	expect(readChains([null])).toMatchObject({ ok: false });
	expect(readChains([{ id: 1, type: "protein", sequence: "MG" }])).toMatchObject({ ok: false });
	expect(readChains([{ id: "A", type: "protein", sequence: 42 }])).toMatchObject({ ok: false });
	expect(readChains([])).toMatchObject({ ok: false });
	expect(readChains([{ id: "A", type: "protein", sequence: "mg" }])).toMatchObject({ ok: false });
});

test("wantsMsaServer needs an explicit opt-in and an enabled endpoint", () => {
	expect(wantsMsaServer("server", false)).toBe(false);
	expect(wantsMsaServer("server", true)).toBe(true);
	expect(wantsMsaServer(undefined, true, "openfold3")).toBe(false);
	expect(wantsMsaServer("server", true, "protenix")).toBe(false);
	expect(wantsMsaServer("single", true)).toBe(false);
	expect(wantsMsaServer(undefined, true)).toBe(false);
	expect(wantsMsaServer(undefined, false)).toBe(false);
});

test("workbench submissions require a reported endpoint and a compatible adapter", () => {
	const remote = { msaMode: "server" as const };
	for (const mode of [undefined, "none", "public-colabfold"] as const) {
		expect(() => toServerOptions(remote, "boltz2", mode)).toThrow("disabled");
	}
	for (const model of ["protenix", "openfold3", "esmfold", "alphafold3"] as const) {
		expect(() => toServerOptions(remote, model, "local")).toThrow("unavailable");
	}
	for (const model of ["boltz1", "boltz2", "chai1"] as const) {
		expect(toServerOptions(remote, model, "local")).toBe(remote);
	}
});

test("settings without an MSA mode never trigger implicit remote requests", () => {
	expect(toServerOptions({ seed: 3 }, "boltz2")).toEqual({ msaMode: "single", seed: 3 });
	expect(toServerOptions({}, "boltz2")).toEqual({ msaMode: "single" });
	const single = { msaMode: "single" as const };
	expect(toServerOptions(single, "boltz2")).toBe(single);
});

test("links carry an optional server name that the site can fill in", () => {
	const link = serverLink("https://fold.example.ts.net", "tok", "  Lab GPU & co ");
	expect(link).toBe("https://fold.example.ts.net/#token=tok&name=Lab%20GPU%20%26%20co");
	expect(parseServerLink(link)).toEqual({ ok: true, connection: { url: "https://fold.example.ts.net", token: "tok" }, name: "Lab GPU & co" });
	expect(serverLink("https://x.example", "tok", "  ")).toBe("https://x.example/#token=tok");
	expect(parseServerLink("https://x.example/#token=tok&name=")).toEqual({ ok: true, connection: { url: "https://x.example", token: "tok" } });
});

test("msaHost shows only the host and port of the alignment service", () => {
	expect(msaHost("https://msa.uni.example:8443/api?key=secret")).toBe("msa.uni.example:8443");
	expect(msaHost("http://10.0.0.5/")).toBe("10.0.0.5");
	expect(msaHost(undefined)).toBeUndefined();
	expect(msaHost("")).toBeUndefined();
	expect(msaHost("not a url")).toBeUndefined();
});

test("toJobChains omits default copies and empty modifications while preserving real extras", () => {
	expect(
		toJobChains([
			{ id: "A", type: "protein", sequence: "MGREE", copies: 1, modifications: [] },
			{ id: "B", type: "ligand", sequence: "ATP", ligandFormat: "ccd", predictAffinity: true, copies: 2 },
		]),
	).toEqual([
		{ id: "A", type: "protein", sequence: "MGREE" },
		{ id: "B", type: "ligand", sequence: "ATP", ligandFormat: "ccd", predictAffinity: true, copies: 2 },
	]);
});

test("readOptions validates ranges and enum values", () => {
	expect(readOptions(undefined)).toEqual({ ok: true });
	expect(
		readOptions({
			recyclingSteps: 3,
			samplingSteps: 50,
			diffusionSamples: 2,
			stepScale: 1.5,
			seed: 42,
			usePotentials: true,
			msaMode: "server",
			outputFormat: "mmcif",
		}),
	).toEqual({
		ok: true,
		options: {
			recyclingSteps: 3,
			samplingSteps: 50,
			diffusionSamples: 2,
			stepScale: 1.5,
			seed: 42,
			usePotentials: true,
			msaMode: "server",
			outputFormat: "mmcif",
		},
	});
	expect(readOptions({ stepScale: 4 })).toEqual({ ok: false, message: "stepScale must be a number from 0.5 to 3.0" });
	expect(readOptions({ recyclingSteps: 0 })).toEqual({ ok: false, message: "recyclingSteps must be an integer from 1 to 10" });
	for (const bad of [
		null,
		[],
		{ samplingSteps: 9 },
		{ diffusionSamples: 11 },
		{ seed: -1 },
		{ usePotentials: "yes" },
		{ msaMode: "nvidia" },
		{ outputFormat: "xyz" },
	]) {
		expect(readOptions(bad).ok).toBe(false);
	}
});

test("readConstraints, readTemplates and readModel validate structured inputs", () => {
	expect(readModel(undefined)).toEqual({ ok: true });
	expect(readModel("chai1")).toEqual({ ok: true, model: "chai1" });
	expect(readModel("unknown").ok).toBe(false);

	expect(
		readConstraints([
			{ type: "pocket", binder: "B", contacts: [["A", 10]], maxDistance: 6, force: true },
			{ type: "bond", atom1: ["A", 1, "SG"], atom2: ["B", 2, "C1"] },
		]),
	).toMatchObject({ ok: true });
	expect(readConstraints("nope").ok).toBe(false);
	expect(readConstraints([{ type: "pocket", binder: "B", contacts: [] }]).ok).toBe(false);
	expect(readConstraints([{ type: "bond", atom1: ["A", 0, "SG"], atom2: ["B", 1, "C1"] }]).ok).toBe(false);
	expect(readConstraints([{ type: "other" }]).ok).toBe(false);

	expect(readTemplates([{ name: "t.cif", format: "cif", text: "data_t", chainId: "A" }])).toMatchObject({ ok: true });
	expect(readTemplates("nope").ok).toBe(false);
	expect(readTemplates([{ name: "", format: "cif", text: "data_t" }]).ok).toBe(false);
	expect(readTemplates([{ name: "t.xyz", format: "xyz", text: "x" }]).ok).toBe(false);
});
