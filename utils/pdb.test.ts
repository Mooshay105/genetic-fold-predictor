import { afterEach, expect, test } from "bun:test";
import { fetchPdbEntry, fetchPdbStructure, normalizePdbId } from "./pdb";

const realFetch = globalThis.fetch;

afterEach(() => {
	globalThis.fetch = realFetch;
});

test("normalizePdbId validates 4-character alphanumeric PDB IDs", () => {
	expect(normalizePdbId(" 1crn ")).toBe("1CRN");
	expect(normalizePdbId("6LU7")).toBe("6LU7");
	expect(normalizePdbId("123")).toBeNull();
	expect(normalizePdbId("ABCDE")).toBeNull();
	expect(normalizePdbId("1C-N")).toBeNull();
});

test("fetchPdbStructure downloads mmCIF from RCSB", async () => {
	globalThis.fetch = (async (url: string) => {
		expect(url).toBe("https://files.rcsb.org/download/1CRN.cif");
		return new Response("data_1CRN\n_atom_site.id\n", { status: 200 });
	}) as unknown as typeof fetch;

	const res = await fetchPdbStructure("1crn");
	expect(res).toEqual({ id: "1CRN", format: "cif", text: "data_1CRN\n_atom_site.id\n" });
});

test("fetchPdbEntry fetches entry metadata and polymer entities", async () => {
	globalThis.fetch = (async (url: string) => {
		if (url.includes("/core/entry/6LU7")) {
			return new Response(
				JSON.stringify({
					struct: { title: "SARS-CoV-2 main protease" },
					rcsb_entry_info: { resolution_combined: [2.16] },
					rcsb_entry_container_identifiers: { polymer_entity_ids: ["1"] },
				}),
			);
		}
		if (url.includes("/core/polymer_entity/6LU7/1")) {
			return new Response(
				JSON.stringify({
					rcsb_polymer_entity: { pdbx_description: "3C-like proteinase" },
					entity_poly: {
						type: "polypeptide(L)",
						pdbx_seq_one_letter_code_can: "SGFRKMAFPS",
						pdbx_strand_id: "A,B",
					},
				}),
			);
		}
		return new Response("not found", { status: 404 });
	}) as unknown as typeof fetch;

	const entry = await fetchPdbEntry("6lu7");
	expect(entry.id).toBe("6LU7");
	expect(entry.title).toBe("SARS-CoV-2 main protease");
	expect(entry.resolution).toBeCloseTo(2.16, 2);
	expect(entry.entities).toEqual([
		{ description: "3C-like proteinase", type: "protein", sequence: "SGFRKMAFPS", copies: 2 },
	]);
});
