/** Base URL of UniProt's REST search endpoint for UniProtKB. */
export const UNIPROT_SEARCH_URL = "https://rest.uniprot.org/uniprotkb/search";

/** Most results one search returns. */
export const UNIPROT_PAGE_SIZE = 25;

/** Matches a UniProtKB accession such as P01308 or A0A023GPI8. */
export const UNIPROT_ACCESSION = /^(?:[OPQ][0-9][A-Z0-9]{3}[0-9]|[A-NR-Z][0-9](?:[A-Z][A-Z0-9]{2}[0-9]){1,2})$/;

/** One UniProtKB entry, reduced to what the app shows and folds. */
export type UniprotEntry = {
	/** Primary accession, such as P01308. */
	accession: string;
	/** Recommended or submitted protein name. */
	name: string;
	/** Scientific name of the source organism, or empty when UniProt gives none. */
	organism: string;
	/** Whether the entry is reviewed (Swiss-Prot). */
	reviewed: boolean;
	/** Amino acid sequence in one-letter codes. */
	sequence: string;
};

/**
 * Builds the UniProt query for what the user typed: an exact accession lookup when the
 * text is an accession, otherwise a search of reviewed (Swiss-Prot) entries.
 * @param text What the user typed.
 * @returns The UniProt query string, or an empty string for blank text.
 */
export function uniprotQuery(text: string): string {
	const trimmed = text.trim();
	if (trimmed === "") return "";
	const upper = trimmed.toUpperCase();
	if (UNIPROT_ACCESSION.test(upper)) return `accession:${upper}`;
	return `(${trimmed}) AND reviewed:true`;
}

/**
 * Builds the search URL for what the user typed.
 * @param text What the user typed.
 * @returns The full request URL, or null for blank text.
 */
export function uniprotSearchUrl(text: string): string | null {
	const query = uniprotQuery(text);
	if (query === "") return null;
	const params = new URLSearchParams({
		query,
		fields: "accession,protein_name,organism_name,sequence",
		format: "json",
		size: String(UNIPROT_PAGE_SIZE),
	});
	return `${UNIPROT_SEARCH_URL}?${params}`;
}

function record(value: unknown): Record<string, unknown> {
	return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

function fullName(value: unknown): string {
	const name = record(record(value).fullName).value;
	return typeof name === "string" ? name : "";
}

function parseEntry(value: unknown): UniprotEntry | null {
	const entry = record(value);
	const accession = entry.primaryAccession;
	const sequence = record(entry.sequence).value;
	if (typeof accession !== "string" || typeof sequence !== "string" || sequence === "") return null;
	const description = record(entry.proteinDescription);
	const submitted = Array.isArray(description.submissionNames) ? description.submissionNames[0] : undefined;
	const name = fullName(description.recommendedName) || fullName(submitted) || accession;
	const organism = record(entry.organism).scientificName;
	return {
		accession,
		name,
		organism: typeof organism === "string" ? organism : "",
		reviewed: typeof entry.entryType === "string" && entry.entryType.includes("reviewed (Swiss-Prot)"),
		sequence,
	};
}

/**
 * Reads the entries out of a UniProt search response, skipping malformed ones.
 * @param body The parsed JSON body.
 * @returns The entries in the order UniProt ranked them.
 */
export function parseUniprotResults(body: unknown): UniprotEntry[] {
	const results = record(body).results;
	if (!Array.isArray(results)) return [];
	return results.map(parseEntry).filter((entry): entry is UniprotEntry => entry !== null);
}

/**
 * Names an entry for the job name field, such as "Homo sapiens: Insulin (P01308)".
 * @param entry The entry.
 * @returns The display name.
 */
export function uniprotEntryTitle(entry: UniprotEntry): string {
	const base = entry.organism === "" ? entry.name : `${entry.organism}: ${entry.name}`;
	return `${base} (${entry.accession})`;
}

/**
 * Links to an entry's page on uniprot.org.
 * @param entry The entry.
 * @returns The entry URL.
 */
export function uniprotEntryUrl(entry: UniprotEntry): string {
	return `https://www.uniprot.org/uniprotkb/${encodeURIComponent(entry.accession)}/entry`;
}

/**
 * Searches UniProtKB from the browser (UniProt allows cross-origin requests).
 * @param text What the user typed.
 * @param signal Aborts the request when the user keeps typing.
 * @returns The matching entries; empty for blank text.
 * @throws Error with a user-facing message when UniProt cannot be reached or refuses the query.
 */
export async function searchUniprot(text: string, signal?: AbortSignal): Promise<UniprotEntry[]> {
	const url = uniprotSearchUrl(text);
	if (url === null) return [];
	let response: Response;
	try {
		response = await fetch(url, { signal, headers: { Accept: "application/json" } });
	} catch (error) {
		if (signal?.aborted) throw error;
		throw new Error("Could not reach UniProt. Check your connection and try again.");
	}
	if (response.status === 400) throw new Error("UniProt could not understand that search.");
	if (!response.ok) throw new Error(`UniProt search failed (HTTP ${response.status}).`);
	return parseUniprotResults(await response.json());
}
