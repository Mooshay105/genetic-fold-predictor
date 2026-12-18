import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { ScreeningRequest } from "../../utils/biosecurity";
import { commecProvider, spawnCommec } from "./commec";
import {
	COMMEC_INPUTS, COMMEC_MIN_DNA, commecArgs, commecPrecheck, COMMEC_PROVIDER, commecStatus, parseCommecOutput,
} from "./commec-contract";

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
	const query = { type: "dna", length: 50 } as const;
	expect(parseCommecOutput(output({ q1: "Pass", q2: "Flag" }), [query, query])).toEqual(new Map([["q1", "pass"], ["q2", "refuse"]]));
	expect(parseCommecOutput(JSON.stringify({ version: "0.6", queries: JSON.parse(output({ q1: "Pass" })) }), [query])?.get("q1")).toBe("pass");
	expect(parseCommecOutput(output({ q1: "Pass" }), [query, query])).toBeNull();
	expect(parseCommecOutput(JSON.stringify({ a: { query: "q1", status: { screen_status: "Pass" } }, b: { query: "q1", status: { screen_status: "Pass" } } }), [query])).toBeNull();
	for (const text of ["", "not json", "[]", "null"]) expect(parseCommecOutput(text, [query])).toBeNull();
});

test("protein and RNA are stopped before commec runs; short DNA is blocked", () => {
	expect(COMMEC_INPUTS).toEqual(["dna"]);
	expect(commecPrecheck(request({ id: "A", type: "protein", sequence: "MKV" }))).toMatchObject({ allowed: false, unavailable: true });
	expect(commecPrecheck(request({ id: "A", type: "rna", sequence: "ACGU".repeat(20) }))).toMatchObject({ allowed: false, unavailable: true });
	expect(commecPrecheck(request(dna(COMMEC_MIN_DNA - 1)))).toMatchObject({ allowed: false, unavailable: true });
	expect(commecPrecheck(request(dna(COMMEC_MIN_DNA)))).toBeNull();
});

test("an unscreenable chain blocks the entire job", async () => {
	const seen: string[][] = [];
	const screener = provider(fakeRun(output({ q1: "Pass" }), 0, seen));
	for (const input of [request(dna(20)), request(dna(20), dna(60, "B"))]) {
		expect(await screener.screen(input, signal)).toMatchObject({ allowed: false, unavailable: true });
	}
	expect(seen).toEqual([]);
});

test("a passing screen clears the job and removes every scratch file", async () => {
	const seen: string[][] = [];
	const decision = await provider(fakeRun(output({ q1: "Pass", q2: "Pass" }), 0, seen)).screen(request(dna(50), dna(50, "B")), signal);
	expect(decision).toEqual({ allowed: true, provider: COMMEC_PROVIDER });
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
	expect(await provider(fakeRun(output({ q1: "Pass", q2: "Warning" }))).screen(request(dna(50), dna(50, "B")), signal))
		.toEqual({ allowed: false, provider: COMMEC_PROVIDER, reason: expect.any(String) });
	for (const run of [fakeRun(output({ q1: "Error" })), fakeRun(output({ q1: "Pass" }), 1), fakeRun(null), fakeRun("{}")]) {
		expect(await provider(run).screen(request(dna(50)), signal)).toMatchObject({ allowed: false, unavailable: true });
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
	expect(await provider(run).screen(request(dna(50)), signal)).toMatchObject({ allowed: false, unavailable: true });
});

test("spawnCommec reports exit codes and missing commands", async () => {
	expect(await spawnCommec("true", [], signal)).toBe(0);
	expect(await spawnCommec("false", [], signal)).toBe(1);
	await expect(spawnCommec(join(work, "no-such-command"), [], signal)).rejects.toThrow();
});

test("a report for the wrong input cannot clear a DNA job", async () => {
	const q1 = { query: "q1", length: 50, status: { screen_status: "Pass" } };
	for (const entry of [{ ...q1, is_protein: true }, { ...q1, length: 51 }]) {
		const screener = provider(fakeRun(JSON.stringify({ q1: entry })));
		expect(await screener.screen(request(dna(50)), signal)).toMatchObject({ allowed: false, unavailable: true });
		expect(readdirSync(work)).toEqual([]);
	}
});

test("a report claiming a newer release cannot start unsupported or mixed jobs", async () => {
	const seen: string[][] = [];
	const screener = provider(fakeRun(JSON.stringify({ commec_info: { commec_version: "2.2.0" } }), 0, seen));
	for (const type of ["protein", "rna"] as const) {
		const chain = { id: "B", type, sequence: "X".repeat(50) };
		for (const input of [request(chain), request(dna(50), chain)]) {
			expect(await screener.screen(input, signal)).toMatchObject({ allowed: false, unavailable: true });
		}
	}
	expect(seen).toEqual([]);
	expect(readdirSync(work)).toEqual([]);
});
