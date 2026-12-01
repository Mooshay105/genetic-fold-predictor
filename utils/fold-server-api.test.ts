import { expect, test } from "bun:test";
import {
	API_MAX_CHAIN_LENGTH,
	API_MAX_CHAINS,
	Job,
	MAX_JOB_CHAINS,
	MAX_JOB_NAME_LENGTH,
	describeJob,
	exceedsApiLimits,
	jobResidues,
	parseServerLink,
	readChains,
	toServerOptions,
	wantsMsaServer,
	readName,
	serverLink,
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

test("spots chains NVIDIA's API cannot take", () => {
	expect(exceedsApiLimits([{ sequence: "A".repeat(4096) }])).toBe(false);
	expect(exceedsApiLimits([{ sequence: "A".repeat(4097) }])).toBe(true);
	expect(exceedsApiLimits(Array.from({ length: 13 }, () => ({ sequence: "AC" })))).toBe(true);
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

test("the API limits sit exactly at NVIDIA's documented maximums", () => {
	expect(exceedsApiLimits(Array.from({ length: API_MAX_CHAINS }, () => ({ sequence: "A".repeat(API_MAX_CHAIN_LENGTH) })))).toBe(false);
	expect(exceedsApiLimits([])).toBe(false);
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

test("wantsMsaServer ignores nvidia and falls back to the server default", () => {
	expect(wantsMsaServer("server", false)).toBe(true);
	expect(wantsMsaServer("nvidia", false)).toBe(false);
	expect(wantsMsaServer("nvidia", true)).toBe(true);
	expect(wantsMsaServer("single", true)).toBe(false);
	expect(wantsMsaServer(undefined, true)).toBe(true);
	expect(wantsMsaServer(undefined, false)).toBe(false);
});

test("toServerOptions drops nvidia and leaves other options alone", () => {
	expect(toServerOptions({ msaMode: "nvidia", seed: 3 })).toEqual({ seed: 3 });
	const single = { msaMode: "single" as const };
	expect(toServerOptions(single)).toBe(single);
});

test("links carry an optional server name that the site can fill in", () => {
	const link = serverLink("https://fold.example.ts.net", "tok", "  Lab GPU & co ");
	expect(link).toBe("https://fold.example.ts.net/#token=tok&name=Lab%20GPU%20%26%20co");
	expect(parseServerLink(link)).toEqual({ ok: true, connection: { url: "https://fold.example.ts.net", token: "tok" }, name: "Lab GPU & co" });
	expect(serverLink("https://x.example", "tok", "  ")).toBe("https://x.example/#token=tok");
	expect(parseServerLink("https://x.example/#token=tok&name=")).toEqual({ ok: true, connection: { url: "https://x.example", token: "tok" } });
});
