import { PolymerType } from "./types";

/** Matches a standard 4-character RCSB PDB ID such as `1CRN` or `6LU7`. */
export const PDB_ID_PATTERN = /^[0-9][A-Za-z0-9]{3}$/;

/** One polymer entity fetched from an RCSB PDB entry. */
export type PdbPolymerEntity = {
	/** Entity description from RCSB. */
	description: string;
	/** Molecule type. */
	type: PolymerType;
	/** Canonical 1-letter sequence. */
	sequence: string;
	/** Number of copies in the asymmetric unit. */
	copies: number;
};

/** Metadata and polymer sequences fetched for an RCSB PDB entry. */
export type PdbEntry = {
	/** Uppercase 4-character PDB ID. */
	id: string;
	/** Entry title. */
	title: string;
	/** Experimental resolution in Å, when available. */
	resolution?: number;
	/** Polymer chains in the entry. */
	entities: PdbPolymerEntity[];
};

/**
 * Validates and normalizes a 4-character PDB ID.
 * @returns Uppercase PDB ID, or null if invalid.
 */
export function normalizePdbId(input: string): string | null {
	const cleaned = input.trim().toUpperCase();
	return PDB_ID_PATTERN.test(cleaned) ? cleaned : null;
}

function mapEntityType(rcsbType: unknown): PolymerType | null {
	if (typeof rcsbType !== "string") return null;
	const lower = rcsbType.toLowerCase();
	if (lower.includes("polypeptide")) return "protein";
	if (lower.includes("polydeoxyribonucleotide")) return "dna";
	if (lower.includes("polyribonucleotide")) return "rna";
	return null;
}

/**
 * Fetches an experimental mmCIF coordinate file from RCSB PDB for superposition / RMSD comparison.
 */
export async function fetchPdbStructure(pdbId: string, signal?: AbortSignal): Promise<{ id: string; text: string; format: "cif" }> {
	const id = normalizePdbId(pdbId);
	if (!id) throw new Error(`"${pdbId}" is not a valid 4-character PDB ID (e.g. 1CRN, 6LU7).`);
	const res = await fetch(`https://files.rcsb.org/download/${id}.cif`, { signal });
	if (res.status === 404) throw new Error(`PDB entry ${id} was not found on RCSB.`);
	if (!res.ok) throw new Error(`Could not download PDB ${id} (HTTP ${res.status}).`);
	const text = await res.text();
	if (!text.trim()) throw new Error(`RCSB returned an empty file for ${id}.`);
	return { id, text, format: "cif" };
}

/**
 * Fetches polymer sequences and metadata for an RCSB PDB entry so it can be loaded directly into the predictor.
 */
export async function fetchPdbEntry(pdbId: string, signal?: AbortSignal): Promise<PdbEntry> {
	const id = normalizePdbId(pdbId);
	if (!id) throw new Error(`"${pdbId}" is not a valid 4-character PDB ID (e.g. 1CRN, 6LU7).`);

	const entryRes = await fetch(`https://data.rcsb.org/rest/v1/core/entry/${id}`, { signal });
	if (entryRes.status === 404) throw new Error(`PDB entry ${id} was not found on RCSB.`);
	if (!entryRes.ok) throw new Error(`Could not fetch PDB ${id} metadata (HTTP ${entryRes.status}).`);
	const entryJson = (await entryRes.json()) as {
		struct?: { title?: string };
		rcsb_entry_info?: { resolution_combined?: number[] };
		rcsb_entry_container_identifiers?: { polymer_entity_ids?: string[] };
	};

	const title = entryJson.struct?.title ?? id;
	const resolution = entryJson.rcsb_entry_info?.resolution_combined?.[0];
	const entityIds = entryJson.rcsb_entry_container_identifiers?.polymer_entity_ids ?? [];

	const entities: PdbPolymerEntity[] = [];
	for (const eid of entityIds) {
		const res = await fetch(`https://data.rcsb.org/rest/v1/core/polymer_entity/${id}/${eid}`, { signal });
		if (!res.ok) continue;
		const json = (await res.json()) as {
			rcsb_polymer_entity?: { pdbx_description?: string };
			entity_poly?: {
				type?: string;
				pdbx_seq_one_letter_code_can?: string;
				pdbx_strand_id?: string;
			};
		};
		const type = mapEntityType(json.entity_poly?.type);
		const seq = (json.entity_poly?.pdbx_seq_one_letter_code_can ?? "").replace(/\s+/g, "").toUpperCase();
		if (!type || seq.length < 2) continue;
		const strands = (json.entity_poly?.pdbx_strand_id ?? "")
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		entities.push({
			description: json.rcsb_polymer_entity?.pdbx_description ?? `Entity ${eid}`,
			type,
			sequence: seq,
			copies: Math.max(1, strands.length),
		});
	}

	if (entities.length === 0) {
		throw new Error(`PDB ${id} has no foldable protein, DNA, or RNA polymer entities.`);
	}
	return { id, title, resolution, entities };
}
