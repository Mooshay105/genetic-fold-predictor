import { afterEach, expect, test } from "bun:test";
import { gzipSync } from "node:zlib";
import { countMsaSequences, extractA3mFromTar, fetchColabfoldMsa, parseCustomMsa } from "./msa";

const realFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = realFetch;
});

function makeTar(fileName: string, content: string): Uint8Array {
	const data = new TextEncoder().encode(content);
	const blocks = Math.ceil(data.length / 512);
	const tar = new Uint8Array((1 + blocks + 2) * 512);
	const enc = new TextEncoder();
	tar.set(enc.encode(fileName), 0);
	const sizeOctal = data.length.toString(8).padStart(11, "0") + "\0";
	tar.set(enc.encode(sizeOctal), 124);
	tar.set(data, 512);
	return tar;
}

test("countMsaSequences and parseCustomMsa handle A3M and CSV formats", () => {
	const a3m = ">query\nMGREE\n>hit1\nMGRDE\n";
	expect(countMsaSequences(a3m, "a3m")).toBe(2);
	const parsedA3m = parseCustomMsa(a3m, "test.a3m");
	expect(parsedA3m.ok).toBe(true);
	if (parsedA3m.ok) {
		expect(parsedA3m.msa.format).toBe("a3m");
		expect(parsedA3m.depth).toBe(2);
	}

	const csv = "key,sequence\n-1,MGREE\n0,MGRDE\n1,MGRQE\n";
	expect(countMsaSequences(csv, "csv")).toBe(3);
	const parsedCsv = parseCustomMsa(csv, "align.csv");
	expect(parsedCsv.ok).toBe(true);
	if (parsedCsv.ok) {
		expect(parsedCsv.msa.format).toBe("csv");
		expect(parsedCsv.depth).toBe(3);
	}

	expect(parseCustomMsa("not valid", "file.txt").ok).toBe(false);
});

test("extractA3mFromTar extracts .a3m contents from tar archives", () => {
	const a3m = ">101\nMKTAYIAK\n>uni_1\nMKTAYVAK\n";
	const tar = makeTar("uniref.a3m", a3m);
	expect(extractA3mFromTar(tar)).toBe(a3m);
	expect(extractA3mFromTar(makeTar("readme.txt", "hello"))).toBeNull();
});

test("fetchColabfoldMsa submits ticket, polls until COMPLETE, and unpacks tar.gz", async () => {
	const a3m = ">101\nMGREEPLNHV\n>homolog1\nMGREEPLNHI\n";
	const tgz = gzipSync(makeTar("uniref.a3m", a3m));
	let pollCount = 0;

	globalThis.fetch = (async (url: string) => {
		if (url.endsWith("/ticket/msa")) {
			return new Response(JSON.stringify({ id: "t-123", status: "PENDING" }));
		}
		if (url.endsWith("/ticket/t-123")) {
			pollCount++;
			return new Response(JSON.stringify({ status: pollCount >= 2 ? "COMPLETE" : "RUNNING" }));
		}
		if (url.endsWith("/result/download/t-123")) {
			return new Response(tgz, { status: 200 });
		}
		return new Response("not found", { status: 404 });
	}) as unknown as typeof fetch;

	const result = await fetchColabfoldMsa("MGREEPLNHV", {
		baseUrl: "https://msa.example.test",
		pollIntervalMs: 1,
		maxWaitMs: 5000,
	});
	expect(result).toBe(a3m);
	expect(pollCount).toBe(2);
});
