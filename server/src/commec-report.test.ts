import { expect, test } from "bun:test";
import { parseCommecOutput } from "./commec-contract";

const protein = [{ type: "protein", length: 50 }] as const;
const dna = [{ type: "dna", length: 50 }] as const;

function report(screenStatus = "Pass") {
	return {
		commec_info: { json_output_version: "0.6" },
		query_info: { number_of_queries: 1, total_query_length: screenStatus === "Skip (too short)" ? 0 : 50 },
		queries: {
			q1: { query: "q1", length: 50, is_protein: true, status: { screen_status: screenStatus } },
		},
	};
}

test("development report statuses are read only for the matching input type", () => {
	for (const [status, result] of [
		["Pass", "pass"], ["Flag", "refuse"], ["Warning", "refuse"], ["Incomplete", "unknown"],
		["Error", "unknown"], ["Skip (too short)", "unknown"], ["Pass (Skipped Taxonomy)", "unknown"],
	]) {
		const text = JSON.stringify(report(status));
		expect(parseCommecOutput(text, protein)?.get("q1")).toBe(result);
		expect(parseCommecOutput(text, dna)).toBeNull();
	}
});

test("release and development reports share format 0.6 but only development declares the input type", () => {
	for (const is_protein of [false, undefined]) {
		const data = report();
		const text = JSON.stringify({ ...data, queries: { q1: { ...data.queries.q1, is_protein } } });
		expect(parseCommecOutput(text, dna)?.get("q1")).toBe("pass");
		expect(parseCommecOutput(text, protein)).toBeNull();
	}
});

test("inconsistent report metadata cannot clear a query", () => {
	const data = report();
	const { q1 } = data.queries;
	for (const patch of [
		{ commec_info: { json_output_version: "0.7" } },
		{ commec_info: undefined },
		{ query_info: undefined },
		{ query_info: { ...data.query_info, number_of_queries: 2 } },
		{ query_info: { ...data.query_info, total_query_length: 51 } },
		{ queries: { q1: { ...q1, length: 51 } } },
		{ queries: { q1: { ...q1, is_protein: "true" } } },
		{ queries: { q1: { ...q1, query: "q2" } } },
		{ queries: { q1, q2: { ...q1, query: "q2" } } },
	]) {
		expect(parseCommecOutput(JSON.stringify({ ...data, ...patch }), protein)).toBeNull();
	}
});

test("each length must match even when the total and query count agree", () => {
	const data = report();
	const { q1 } = data.queries;
	const text = JSON.stringify({
		...data,
		query_info: { number_of_queries: 2, total_query_length: 130 },
		queries: { q2: { ...q1, query: "q2", length: 80 }, q1 },
	});
	const second = { type: "protein", length: 80 } as const;
	expect(parseCommecOutput(text, [protein[0], second])?.size).toBe(2);
	expect(parseCommecOutput(text, [second, protein[0]])).toBeNull();
});

test("database metadata alone cannot identify a complete DNA report", () => {
	const q1 = { ...report().queries.q1, is_protein: false };
	expect(parseCommecOutput(JSON.stringify({ database_info: {}, queries: { q1 } }), dna)).toBeNull();
});

test("a length skip contributes zero to the total and preserves another query's refusal", () => {
	const data = report("Flag");
	const q1 = { ...data.queries.q1, is_protein: false };
	const q2 = { ...q1, query: "q2", length: 100001, status: { screen_status: "Skip (too long)" } };
	const text = JSON.stringify({
		...data,
		query_info: { number_of_queries: 2, total_query_length: 50 },
		queries: { q1, q2 },
	});
	expect(parseCommecOutput(text, [dna[0], { type: "dna", length: q2.length }]))
		.toEqual(new Map([["q1", "refuse"], ["q2", "unknown"]]));
});

test("a software version cannot establish schema or input support", () => {
	const data = report();
	const commec_info = { commec_version: "2.2.0" };
	expect(parseCommecOutput(JSON.stringify({ ...data, commec_info }), protein)).toBeNull();
	const q1 = { ...data.queries.q1, is_protein: undefined };
	const text = JSON.stringify({ ...data, commec_info: { ...commec_info, ...data.commec_info }, queries: { q1 } });
	expect(parseCommecOutput(text, protein)).toBeNull();
});
