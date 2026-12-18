import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ScreeningRequest } from "../../utils/biosecurity";
import {
	COMMEC_MIN_DNA, COMMEC_PROTEIN_SUPPORTED, commecArgs, commecPrecheck, commecProvider, commecShortNote, commecStatus, parseCommecOutput, spawnCommec,
} from "./commec";

const work = mkdtempSync(join(tmpdir(), "commec-test-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));

const dna = (length: number, id = "A") => ({ id, type: "dna" as const, sequence: "ACGT".repeat(length).slice(0, length) });
const request = (...sequences: ScreeningRequest["sequences"]): ScreeningRequest => ({ kind: "fold", sequences });
const output = (statuses: Record<string, unknown>) =>
	JSON.stringify(Object.fromEntries(Object.entries(statuses).map(([query, status]) => [query, { query, length: 50, status: { screen_status: status } }])));

function fakeRun(json: string | null, code = 0, seen: string[][] = []) {
	return async (_command: string, args: string[]) => {
		seen.push(args);
		const prefix = args[args.indexOf("--output") + 1];
		if (json !== null) writeFileSync(prefix + ".output.json", json);
		return code;
	};
}

const provider = (run: ReturnType<typeof fakeRun>) => commecProvider({ command: "commec", databases: "/db", workDir: work, run });
const signal = new AbortController().signal;

test("commecArgs uses only the documented screen flags", () => {
	expect(commecArgs("/in.fasta", "/db", "/out/query")).toEqual(["screen", "/in.fasta", "--databases", "/db", "--output", "/out/query"]);
	expect(commecArgs("/in.fasta", "/db", "/out/query", 8)).toContain("--threads");
});

test("only an explicit pass clears a query", () => {
	expect(commecStatus("Pass")).toBe("pass");
	for (const value of ["Flag", "Warning", "warn", "MIXED"]) expect(commecStatus(value)).toBe("refuse");
	for (const value of ["Error", "Skip", "-", "", undefined, 3, "flag (cleared)"]) expect(commecStatus(value)).toBe("unknown");
});

test("parseCommecOutput needs every query exactly once", () => {
	expect(parseCommecOutput(output({ q1: "Pass", q2: "Flag" }), ["q1", "q2"])).toEqual(new Map([["q1", "pass"], ["q2", "refuse"]]));
	expect(parseCommecOutput(JSON.stringify({ version: "0.6", queries: JSON.parse(output({ q1: "Pass" })) }), ["q1"])?.get("q1")).toBe("pass");
	expect(parseCommecOutput(output({ q1: "Pass" }), ["q1", "q2"])).toBeNull();
	expect(parseCommecOutput(JSON.stringify({ a: { query: "q1", status: { screen_status: "Pass" } }, b: { query: "q1", status: { screen_status: "Pass" } } }), ["q1"])).toBeNull();
	for (const text of ["", "not json", "[]", "null"]) expect(parseCommecOutput(text, ["q1"])).toBeNull();
});

test("protein and RNA are stopped before commec runs; short DNA is allowed with a note", () => {
	expect(COMMEC_PROTEIN_SUPPORTED).toBe(false);
	expect(commecPrecheck(request({ id: "A", type: "protein", sequence: "MKV" }))).toMatchObject({ allowed: false, unavailable: true });
	expect(commecPrecheck(request({ id: "A", type: "rna", sequence: "ACGU".repeat(20) }))).toMatchObject({ allowed: false, unavailable: true });
	expect(commecPrecheck(request(dna(COMMEC_MIN_DNA - 1)))).toBeNull();
	expect(commecPrecheck(request(dna(COMMEC_MIN_DNA)))).toBeNull();
	expect(commecShortNote([dna(COMMEC_MIN_DNA)])).toBeUndefined();
	expect(commecShortNote([dna(COMMEC_MIN_DNA - 1, "A")])).toContain("Chain A is shorter than 42 bases");
	expect(commecShortNote([dna(10, "A"), dna(20, "B")])).toContain("Chains A, B are shorter than 42 bases");
});

test("short DNA clears with a note; mixed jobs still screen longer chains", async () => {
	const seen: string[][] = [];
	const shortOnly = await provider(fakeRun(output({ q1: "Pass" }), 0, seen)).screen(request(dna(20, "A")), signal);
	expect(shortOnly).toEqual({
		allowed: true,
		provider: "commec",
		note: `Chain A is shorter than ${COMMEC_MIN_DNA} bases and was not screened.`,
	});
	expect(seen).toEqual([]);

	let fasta = "";
	const mixed = await provider(async (_command, args) => {
		fasta = readFileSync(args[1], "utf8");
		writeFileSync(args[args.indexOf("--output") + 1] + ".output.json", output({ q1: "Pass" }));
		return 0;
	}).screen(request(dna(20, "A"), dna(60, "B")), signal);
	expect(fasta).toBe(">q1\n" + dna(60).sequence + "\n");
	expect(mixed).toEqual({
		allowed: true,
		provider: "commec",
		note: `Chain A is shorter than ${COMMEC_MIN_DNA} bases and was not screened.`,
	});

	const refusedMixed = await provider(fakeRun(output({ q1: "Flag" }))).screen(request(dna(20, "A"), dna(60, "B")), signal);
	expect(refusedMixed).toMatchObject({ allowed: false, provider: "commec" });

	const blockedMixed = await provider(fakeRun(output({ q1: "Pass" }))).screen(
		request(dna(20, "A"), { id: "B", type: "protein", sequence: "MKV" }),
		signal,
	);
	expect(blockedMixed).toMatchObject({ allowed: false, unavailable: true });
});

test("a passing screen clears the job and removes every scratch file", async () => {
	const seen: string[][] = [];
	const decision = await provider(fakeRun(output({ q1: "Pass", q2: "Pass" }), 0, seen)).screen(request(dna(60), dna(80, "B")), signal);
	expect(decision).toEqual({ allowed: true, provider: "commec" });
	const fasta = seen[0][1];
	expect(seen[0].slice(2, 4)).toEqual(["--databases", "/db"]);
	expect(existsSync(fasta)).toBe(false);
	expect(readdirSync(work)).toEqual([]);
});

test("the FASTA uses neutral query names, never chain IDs", async () => {
	let text = "";
	await provider(async (_command, args) => {
		text = readFileSync(args[1], "utf8");
		writeFileSync(args[args.indexOf("--output") + 1] + ".output.json", output({ q1: "Pass" }));
		return 0;
	}).screen(request(dna(50, "secret-chain")), signal);
	expect(text).toBe(">q1\n" + dna(50).sequence + "\n");
});

test("flags refuse; errors, bad exits and missing output are outages", async () => {
	expect(await provider(fakeRun(output({ q1: "Pass", q2: "Warning" }))).screen(request(dna(60), dna(60, "B")), signal))
		.toMatchObject({ allowed: false, provider: "commec" });
	for (const run of [fakeRun(output({ q1: "Error" })), fakeRun(output({ q1: "Pass" }), 1), fakeRun(null), fakeRun("{}")]) {
		expect(await provider(run).screen(request(dna(60)), signal)).toMatchObject({ allowed: false, unavailable: true });
	}
	expect(readdirSync(work)).toEqual([]);
});

test("two output files are ambiguous", async () => {
	const run = async (_command: string, args: string[]) => {
		const prefix = args[args.indexOf("--output") + 1];
		writeFileSync(prefix + ".output.json", output({ q1: "Pass" }));
		mkdirSync(prefix + "_output");
		writeFileSync(join(prefix + "_output", "other.output.json"), output({ q1: "Pass" }));
		return 0;
	};
	expect(await provider(run).screen(request(dna(60)), signal)).toMatchObject({ allowed: false, unavailable: true });
});

test("spawnCommec reports exit codes and missing commands", async () => {
	expect(await spawnCommec("true", [], signal)).toBe(0);
	expect(await spawnCommec("false", [], signal)).toBe(1);
	await expect(spawnCommec(join(work, "no-such-command"), [], signal)).rejects.toThrow();
});
