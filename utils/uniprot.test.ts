import { afterEach, expect, test } from "bun:test";
import {
	UNIPROT_PAGE_SIZE,
	UNIPROT_SEARCH_URL,
	UniprotEntry,
	parseUniprotResults,
	searchUniprot,
	uniprotEntryTitle,
	uniprotEntryUrl,
	uniprotQuery,
	uniprotSearchUrl,
} from "./uniprot";

const realFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = realFetch;
});

function stubFetch(respond: (url: string, init: RequestInit) => Response | Promise<Response>) {
	const calls: string[] = [];
	globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
		calls.push(url);
		return respond(url, init);
	}) as unknown as typeof fetch;
	return calls;
}

const insulin = {
	entryType: "UniProtKB reviewed (Swiss-Prot)",
	primaryAccession: "P01308",
	organism: { scientificName: "Homo sapiens", commonName: "Human" },
	proteinDescription: { recommendedName: { fullName: { value: "Insulin" } } },
	sequence: { value: "MALWMRLLPLL", length: 11 },
};

const unreviewed = {
	entryType: "UniProtKB unreviewed (TrEMBL)",
	primaryAccession: "A0A023GPI8",
	organism: { scientificName: "Canavalia lineata" },
	proteinDescription: { submissionNames: [{ fullName: { value: "Lectin alpha chain" } }] },
	sequence: { value: "ADTIVAVELD" },
};

test("uniprotQuery looks up accessions exactly and searches reviewed entries otherwise", () => {
	expect(uniprotQuery("  ")).toBe("");
	expect(uniprotQuery(" p01308 ")).toBe("accession:P01308");
	expect(uniprotQuery("A0A023GPI8")).toBe("accession:A0A023GPI8");
	expect(uniprotQuery("insulin human")).toBe("(insulin human) AND reviewed:true");
	expect(uniprotQuery("insulin OR ubiquitin")).toBe("(insulin OR ubiquitin) AND reviewed:true");
});

test("uniprotSearchUrl asks for JSON with only the fields the app uses", () => {
	expect(uniprotSearchUrl("")).toBeNull();
	const url = new URL(uniprotSearchUrl("green fluorescent") ?? "");
	expect(`${url.origin}${url.pathname}`).toBe(UNIPROT_SEARCH_URL);
	expect(url.searchParams.get("query")).toBe("(green fluorescent) AND reviewed:true");
	expect(url.searchParams.get("fields")).toBe("accession,protein_name,organism_name,sequence");
	expect(url.searchParams.get("format")).toBe("json");
	expect(url.searchParams.get("size")).toBe(String(UNIPROT_PAGE_SIZE));
});

test("parseUniprotResults reads recommended and submitted names", () => {
	expect(parseUniprotResults({ results: [insulin, unreviewed] })).toEqual([
		{ accession: "P01308", name: "Insulin", organism: "Homo sapiens", reviewed: true, sequence: "MALWMRLLPLL" },
		{
			accession: "A0A023GPI8",
			name: "Lectin alpha chain",
			organism: "Canavalia lineata",
			reviewed: false,
			sequence: "ADTIVAVELD",
		},
	]);
});

test("parseUniprotResults skips malformed entries and falls back to the accession as a name", () => {
	const bare = { primaryAccession: "Q00001", sequence: { value: "MKV" } };
	expect(
		parseUniprotResults({
			results: [null, "x", { primaryAccession: "Q00002" }, { sequence: { value: "MK" } }, { ...bare, sequence: { value: "" } }, bare],
		}),
	).toEqual([{ accession: "Q00001", name: "Q00001", organism: "", reviewed: false, sequence: "MKV" }]);
	expect(parseUniprotResults(null)).toEqual([]);
	expect(parseUniprotResults({ results: "nope" })).toEqual([]);
});

test("uniprotEntryTitle and uniprotEntryUrl describe an entry", () => {
	const entry: UniprotEntry = { accession: "P01308", name: "Insulin", organism: "Homo sapiens", reviewed: true, sequence: "M" };
	expect(uniprotEntryTitle(entry)).toBe("Homo sapiens: Insulin (P01308)");
	expect(uniprotEntryTitle({ ...entry, organism: "" })).toBe("Insulin (P01308)");
	expect(uniprotEntryUrl(entry)).toBe("https://www.uniprot.org/uniprotkb/P01308/entry");
});

test("searchUniprot returns nothing for blank text without calling UniProt", async () => {
	const calls = stubFetch(() => Response.json({ results: [] }));
	expect(await searchUniprot("   ")).toEqual([]);
	expect(calls).toEqual([]);
});

test("searchUniprot fetches and parses the results", async () => {
	const calls = stubFetch((_url, init) => {
		expect((init.headers as Record<string, string>).Accept).toBe("application/json");
		return Response.json({ results: [insulin] });
	});
	const results = await searchUniprot("insulin");
	expect(results.map((entry) => entry.accession)).toEqual(["P01308"]);
	expect(calls).toEqual([uniprotSearchUrl("insulin") ?? ""]);
});

test("searchUniprot explains bad queries, server errors and network failures", async () => {
	stubFetch(() => new Response("bad", { status: 400 }));
	await expect(searchUniprot("((")).rejects.toThrow("UniProt could not understand that search.");
	stubFetch(() => new Response("down", { status: 503 }));
	await expect(searchUniprot("insulin")).rejects.toThrow("UniProt search failed (HTTP 503).");
	stubFetch(() => {
		throw new TypeError("Failed to fetch");
	});
	await expect(searchUniprot("insulin")).rejects.toThrow("Could not reach UniProt.");
});

test("searchUniprot passes an abort through unchanged", async () => {
	const controller = new AbortController();
	controller.abort();
	const abort = new DOMException("Aborted", "AbortError");
	stubFetch(() => {
		throw abort;
	});
	await expect(searchUniprot("insulin", controller.signal)).rejects.toBe(abort);
});
