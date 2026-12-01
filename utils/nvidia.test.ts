import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import {
	extractNvidiaErrorDetail,
	fetchNvidiaMsa,
	limitMsaDatabases,
	parseNvidiaMsaResponse,
	postNvidiaNim,
	summarizeNvidiaDetail,
} from "./nvidia";

const realFetch = globalThis.fetch;
const realError = console.error;

beforeEach(() => {
	console.error = () => {};
});

afterEach(() => {
	globalThis.fetch = realFetch;
	console.error = realError;
});

describe("nvidia helpers", () => {
	test("parseNvidiaMsaResponse reads database A3M entries in object or string form", () => {
		const parsed = parseNvidiaMsaResponse({
			alignments: {
				uniref30_2302: { a3m: { alignment: ">1\nMGREE\n", format: "a3m" } },
				envdb: { a3m: ">1\nMGREE\n>2\nMGREK\n" },
				empty: { a3m: { alignment: "   " } },
				ignored: "not-an-object",
			},
		});
		expect(parsed).toEqual({
			uniref30_2302: { a3m: { alignment: ">1\nMGREE\n", format: "a3m" } },
			envdb: { a3m: { alignment: ">1\nMGREE\n>2\nMGREK\n", format: "a3m" } },
		});
		expect(parseNvidiaMsaResponse({})).toBeNull();
		expect(parseNvidiaMsaResponse({ alignments: [] })).toBeNull();
	});

	test("limitMsaDatabases caps to 3 entries and prioritizes sequence databases over PDB templates", () => {
		const capped = limitMsaDatabases({
			pdb70_220313: 1,
			uniref30_2302: 2,
			colabfold_envdb_202108: 3,
			mgnify: 4,
			other_db: 5,
		});
		expect(Object.keys(capped)).toEqual(["uniref30_2302", "colabfold_envdb_202108", "mgnify"]);
	});

	test("fetchNvidiaMsa posts to NVIDIA MSA Search and parses alignments", async () => {
		const urls: string[] = [];
		globalThis.fetch = (async (url: string) => {
			urls.push(url);
			return new Response(
				JSON.stringify({
					alignments: {
						uniref30: { a3m: { alignment: ">q\nMGREEPLNHV\n", format: "a3m" } },
					},
				}),
			);
		}) as unknown as typeof fetch;

		const res = await fetchNvidiaMsa("MGREEPLNHV", "test-key");
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.alignments.uniref30.a3m.alignment).toContain("MGREEPLNHV");
		}
		expect(urls[0]).toContain("colabfold/msa-search/predict");
	});

	test("fetchNvidiaMsa reports empty or malformed MSA responses", async () => {
		globalThis.fetch = (async () => new Response(JSON.stringify({ alignments: {} }))) as unknown as typeof fetch;
		expect(await fetchNvidiaMsa("MGREE", "k")).toMatchObject({ ok: false, status: 502 });

		globalThis.fetch = (async () => new Response("not-json")) as unknown as typeof fetch;
		expect(await fetchNvidiaMsa("MGREE", "k")).toMatchObject({ ok: false, status: 502 });

		globalThis.fetch = (async () => new Response("rate limited", { status: 429 })) as unknown as typeof fetch;
		expect(await fetchNvidiaMsa("MGREE", "k")).toMatchObject({ ok: false, status: 429 });
	});

	test("summarizeNvidiaDetail and extractNvidiaErrorDetail clean messages", () => {
		expect(summarizeNvidiaDetail("Bad input\nTraceback (most recent call last):\n  line 1")).toBe("Bad input");
		expect(extractNvidiaErrorDetail(JSON.stringify({ error: "boom" }))).toBe("boom");
	});

	test("postNvidiaNim passes custom headers", async () => {
		let seenHeaders: Record<string, string> | undefined;
		globalThis.fetch = (async (_url: string, init?: RequestInit) => {
			seenHeaders = init?.headers as Record<string, string>;
			return new Response('{"ok":true}');
		}) as unknown as typeof fetch;

		const res = await postNvidiaNim("https://example.test/nim", { a: 1 }, "secret", "demo", {
			"X-Include-Runtime-Metrics": "false",
		});
		expect(res.ok).toBe(true);
		expect(seenHeaders?.["X-Include-Runtime-Metrics"]).toBe("false");
		expect(seenHeaders?.Authorization).toBe("Bearer secret");
	});
});

describe("error detail objects", () => {
	test("extractNvidiaErrorDetail reads the message of an error object", () => {
		expect(extractNvidiaErrorDetail(JSON.stringify({ error: { code: "request_too_large", message: "Too big" } }))).toBe("Too big");
	});
});

describe("shared deadline", () => {
	test("postNvidiaNim answers 504 without sending when the shared clock is already out of time", async () => {
		let called = false;
		globalThis.fetch = (async () => {
			called = true;
			return new Response("{}");
		}) as typeof fetch;
		const res = await postNvidiaNim("https://example.test/nim", {}, "secret", "demo", undefined, Date.now() - 270_000);
		expect(res).toMatchObject({ ok: false, status: 504 });
		expect(called).toBe(false);
	});
});
