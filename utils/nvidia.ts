/** NVCF async status polling base URL. */
export const NVIDIA_STATUS_ENDPOINT = "https://api.nvcf.nvidia.com/v2/nvcf/pexec/status/";

/** NVIDIA BioNeMo ColabFold MMseqs2 MSA Search endpoint. */
export const NVIDIA_MSA_ENDPOINT = "https://health.api.nvidia.com/v1/biology/colabfold/msa-search/predict";

/** Seconds NVIDIA holds each request open before answering 202 and leaving us to poll. */
export const NVIDIA_POLL_SECONDS = 60;

/** Total time to wait for a BioNeMo request, kept under the page's `maxDuration` of 300 s. */
export const NVIDIA_DEADLINE_MS = 280_000;

/** Longest structure text a design request may carry, kept under the 1 MB limit of Next.js server actions. */
export const MAX_DESIGN_INPUT_CHARS = 900_000;

/** Friendly explanations for HTTP statuses the NVIDIA API returns. */
export const NVIDIA_STATUS_MESSAGES: Record<number, string> = {
	401: "The server's NVIDIA API key is missing or was rejected.",
	402: "The NVIDIA account is out of credits.",
	403: "The NVIDIA API key is not allowed to use this model.",
	404: "The model was not found on NVIDIA's API.",
	422: "The model rejected the input.",
	429: "Too many requests to NVIDIA right now. Wait a moment and try again.",
	500: "NVIDIA's service had an internal error. Try again later, or switch model.",
	503: "The model is unavailable right now. Try again later, or switch model.",
	504: "The model timed out. Try fewer or shorter chains.",
};

/** One database entry returned by NVIDIA MSA Search in A3M format. */
export type NvidiaA3mAlignment = {
	a3m: {
		alignment: string;
		format: "a3m";
	};
};

/** Result of a raw NVIDIA BioNeMo NIM POST + NVCF polling call. */
export type NvidiaCallResult =
	| { ok: true; body: string; durationMs: number }
	| { ok: false; status: number; message: string };

/**
 * Strips Python tracebacks and trims long API error details for display.
 * @param detail Raw detail text.
 * @returns Cleaned summary string at most 200 characters long.
 */
export function summarizeNvidiaDetail(detail: string): string {
	const [head] = detail.split(/\s*Traceback \(most recent call last\)/);
	const clean = head.replace(/\s+/g, " ").trim();
	return clean.length > 200 ? `${clean.slice(0, 197)}...` : clean;
}

/**
 * Extracts a human-readable error message from a JSON or plain-text NVIDIA API response body.
 * @param body Raw HTTP response text.
 * @returns Extracted error string.
 */
export function extractNvidiaErrorDetail(body: string): string {
	try {
		const json = JSON.parse(body);
		const detail = json.detail ?? json.message ?? json.error ?? json.title;
		if (typeof detail === "string") return detail;
		if (Array.isArray(detail)) {
			return detail
				.map((item) => (typeof item === "string" ? item : (item?.msg ?? JSON.stringify(item))))
				.join("; ");
		}
		if (detail && typeof detail === "object" && typeof (detail as { message?: unknown }).message === "string") {
			return (detail as { message: string }).message;
		}
		if (detail !== undefined) return JSON.stringify(detail);
	} catch {}
	return body.trim();
}

/**
 * Posts a JSON payload to an NVIDIA BioNeMo NIM endpoint, polling NVCF status on HTTP 202.
 * @param endpoint Full NVIDIA BioNeMo URL.
 * @param payload JSON-serializable request body.
 * @param apiKey Bearer token from `NVIDIA_API_KEY`.
 * @param label Short model label used in server error logs.
 * @param extraHeaders Optional extra request headers.
 * @param clockStart Epoch milliseconds the whole request began at, so earlier steps (such as MSA Search)
 * count against the same deadline; defaults to now.
 * @returns Raw response body and duration, or structured HTTP error.
 */
export async function postNvidiaNim(
	endpoint: string,
	payload: unknown,
	apiKey: string,
	label: string,
	extraHeaders?: Record<string, string>,
	clockStart?: number,
): Promise<NvidiaCallResult> {
	const headers: Record<string, string> = {
		Authorization: `Bearer ${apiKey}`,
		Accept: "application/json",
		"Content-Type": "application/json",
		"NVCF-POLL-SECONDS": String(NVIDIA_POLL_SECONDS),
		...extraHeaders,
	};
	const started = Date.now();
	const clock = clockStart ?? started;

	if (Date.now() - clock + NVIDIA_POLL_SECONDS * 1000 > NVIDIA_DEADLINE_MS) {
		console.error(`Prediction (${label}): out of time before sending`);
		return { ok: false, status: 504, message: NVIDIA_STATUS_MESSAGES[504] };
	}

	let response: Response;
	try {
		response = await fetch(endpoint, {
			method: "POST",
			headers,
			body: JSON.stringify(payload),
		});
		while (response.status === 202) {
			const requestId = response.headers.get("nvcf-reqid");
			if (!requestId) break;
			if (Date.now() - clock + NVIDIA_POLL_SECONDS * 1000 > NVIDIA_DEADLINE_MS) {
				console.error(`Prediction (${label}): gave up waiting for ${requestId}`);
				return { ok: false, status: 504, message: NVIDIA_STATUS_MESSAGES[504] };
			}
			response = await fetch(`${NVIDIA_STATUS_ENDPOINT}${requestId}`, { headers });
		}
	} catch (error) {
		console.error(`Prediction (${label}): request failed`, error);
		return { ok: false, status: 0, message: "Could not reach the NVIDIA API." };
	}

	const body = await response.text();
	if (response.status !== 200) {
		const raw = extractNvidiaErrorDetail(body);
		const detail = summarizeNvidiaDetail(raw);
		console.error(`Prediction (${label}): HTTP ${response.status} ${response.statusText}: ${raw.slice(0, 2000)}`);
		const summary = NVIDIA_STATUS_MESSAGES[response.status] ?? `The model returned HTTP ${response.status}.`;
		return {
			ok: false,
			status: response.status,
			message: detail && !summary.includes(detail) ? `${summary} (${detail})` : summary,
		};
	}

	return { ok: true, body, durationMs: Date.now() - started };
}

/** Maximum number of MSA database entries accepted by NVIDIA folding NIMs (e.g. OpenFold3). */
export const NVIDIA_MAX_MSA_DATABASES = 3;

function msaDatabaseRank(dbName: string): number {
	const lower = dbName.toLowerCase();
	if (lower.includes("uniref30")) return 0;
	if (lower.includes("colabfold_envdb") || lower.includes("envdb")) return 1;
	if (lower.includes("uniref90")) return 2;
	if (lower.includes("bfd")) return 3;
	if (lower.includes("mgnify")) return 4;
	if (lower.includes("pdb")) return 10;
	return 5;
}

/**
 * Limits an MSA database map to at most `maxEntries` databases, prioritizing broad sequence
 * databases (UniRef, ColabFold EnvDB, BFD, MGnify) over smaller or template databases.
 * @param alignments Map of database names to alignment records.
 * @param maxEntries Maximum entries to keep (defaults to `NVIDIA_MAX_MSA_DATABASES`).
 * @returns Capped alignment map.
 */
export function limitMsaDatabases<T>(
	alignments: Record<string, T>,
	maxEntries: number = NVIDIA_MAX_MSA_DATABASES,
): Record<string, T> {
	const entries = Object.entries(alignments);
	if (entries.length <= maxEntries) return alignments;
	entries.sort(([a], [b]) => msaDatabaseRank(a) - msaDatabaseRank(b) || a.localeCompare(b));
	return Object.fromEntries(entries.slice(0, maxEntries));
}

/**
 * Parses database-keyed A3M alignments out of an NVIDIA MSA Search JSON response,
 * capped to `NVIDIA_MAX_MSA_DATABASES` so downstream folding NIMs accept the payload.
 * @param json Parsed response body.
 * @returns Map of database name to `{ a3m: { alignment, format: "a3m" } }`, or null when empty.
 */
export function parseNvidiaMsaResponse(json: unknown): Record<string, NvidiaA3mAlignment> | null {
	const data = (json ?? {}) as Record<string, unknown>;
	const rawAlignments = data.alignments;
	if (!rawAlignments || typeof rawAlignments !== "object" || Array.isArray(rawAlignments)) {
		return null;
	}
	const out: Record<string, NvidiaA3mAlignment> = {};
	for (const [dbName, formats] of Object.entries(rawAlignments as Record<string, unknown>)) {
		if (!formats || typeof formats !== "object" || Array.isArray(formats)) continue;
		const a3mEntry = (formats as Record<string, unknown>).a3m;
		let alignment: string | undefined;
		if (typeof a3mEntry === "string") {
			alignment = a3mEntry;
		} else if (a3mEntry && typeof a3mEntry === "object" && typeof (a3mEntry as Record<string, unknown>).alignment === "string") {
			alignment = (a3mEntry as Record<string, unknown>).alignment as string;
		}
		if (alignment && alignment.trim() !== "") {
			out[dbName] = { a3m: { alignment, format: "a3m" } };
		}
	}
	return Object.keys(out).length > 0 ? limitMsaDatabases(out) : null;
}

/**
 * Calls NVIDIA's BioNeMo MSA Search NIM to build A3M alignments for a protein sequence.
 * @param sequence Cleaned protein amino acid sequence.
 * @param apiKey Bearer token from `NVIDIA_API_KEY`.
 * @param clockStart Epoch milliseconds the whole request began at, for the shared deadline.
 * @returns Parsed database alignments, or a structured error.
 */
export async function fetchNvidiaMsa(
	sequence: string,
	apiKey: string,
	clockStart?: number,
): Promise<{ ok: true; alignments: Record<string, NvidiaA3mAlignment> } | { ok: false; status: number; message: string }> {
	const res = await postNvidiaNim(
		NVIDIA_MSA_ENDPOINT,
		{
			sequence,
			databases: ["all"],
			search_type: "colabfold",
			e_value: 0.0001,
			output_alignment_formats: ["a3m"],
		},
		apiKey,
		"msa-search",
		undefined,
		clockStart,
	);
	if (!res.ok) return res;
	try {
		const parsed = parseNvidiaMsaResponse(JSON.parse(res.body));
		if (!parsed) {
			return { ok: false, status: 502, message: "NVIDIA MSA Search returned no A3M alignments." };
		}
		return { ok: true, alignments: parsed };
	} catch {
		return { ok: false, status: 502, message: "NVIDIA MSA Search returned invalid JSON." };
	}
}
