import { CustomMsa } from "./types";

/** Default public ColabFold MMseqs2 API endpoint. */
export const DEFAULT_COLABFOLD_MSA_URL = "https://api.colabfold.com";

/**
 * Counts the number of aligned sequences in an `.a3m` or `.csv` MSA file.
 */
export function countMsaSequences(content: string, format: "a3m" | "csv"): number {
	const lines = content.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
	if (format === "a3m") {
		return lines.filter((l) => l.startsWith(">")).length;
	}
	// CSV: skip header line (`key,sequence`)
	if (lines.length <= 1) return 0;
	const hasHeader = /^key\s*,\s*sequence/i.test(lines[0]);
	return hasHeader ? lines.length - 1 : lines.length;
}

/**
 * Validates and parses an uploaded `.a3m` or `.csv` alignment file.
 */
export function parseCustomMsa(
	content: string,
	fileName?: string,
): { ok: true; msa: CustomMsa; depth: number } | { ok: false; message: string } {
	const trimmed = content.trim();
	if (!trimmed) return { ok: false, message: "MSA file is empty." };
	const lower = (fileName ?? "").toLowerCase();
	let format: "a3m" | "csv";
	if (lower.endsWith(".csv") || /^key\s*,\s*sequence/i.test(trimmed)) {
		format = "csv";
	} else if (lower.endsWith(".a3m") || lower.endsWith(".fas") || lower.endsWith(".fasta") || trimmed.startsWith(">")) {
		format = "a3m";
	} else {
		return { ok: false, message: "Unrecognized MSA format. Upload an .a3m (FASTA/A3M) or .csv (key,sequence) file." };
	}
	const depth = countMsaSequences(trimmed, format);
	if (depth < 1) {
		return { ok: false, message: `No aligned sequences found in ${format.toUpperCase()} file.` };
	}
	return {
		ok: true,
		msa: { format, content: `${trimmed}\n`, ...(fileName ? { name: fileName } : {}) },
		depth,
	};
}

/**
 * Extracts the first `.a3m` text file from a GNU/USTAR `.tar` buffer (uncompressed).
 */
export function extractA3mFromTar(tar: Uint8Array): string | null {
	const decoder = new TextDecoder();
	let offset = 0;
	while (offset + 512 <= tar.length) {
		const header = tar.subarray(offset, offset + 512);
		// Check for empty end-of-archive block
		let empty = true;
		for (let i = 0; i < 512; i++) {
			if (header[i] !== 0) {
				empty = false;
				break;
			}
		}
		if (empty) break;
		const nameRaw = decoder.decode(header.subarray(0, 100));
		const name = nameRaw.split("\0")[0].trim();
		const sizeRaw = decoder.decode(header.subarray(124, 136)).split("\0")[0].trim();
		const size = Number.parseInt(sizeRaw, 8) || 0;
		const dataStart = offset + 512;
		const dataEnd = Math.min(tar.length, dataStart + size);
		if (name.endsWith(".a3m") && size > 0) {
			return decoder.decode(tar.subarray(dataStart, dataEnd));
		}
		offset = dataStart + Math.ceil(size / 512) * 512;
	}
	return null;
}

async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
	// Works in Node/Bun (via node:zlib) and modern browsers (DecompressionStream)
	if (typeof DecompressionStream !== "undefined") {
		const ds = new DecompressionStream("gzip");
		const writer = ds.writable.getWriter();
		const copy = new Uint8Array(bytes.byteLength);
		copy.set(bytes);
		void writer.write(copy);
		void writer.close();
		const chunks: Uint8Array[] = [];
		const reader = ds.readable.getReader();
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (value) chunks.push(value);
		}
		const total = chunks.reduce((sum, c) => sum + c.length, 0);
		const out = new Uint8Array(total);
		let pos = 0;
		for (const chunk of chunks) {
			out.set(chunk, pos);
			pos += chunk.length;
		}
		return out;
	}
	const { gunzipSync } = await import("node:zlib");
	return new Uint8Array(gunzipSync(bytes));
}

/**
 * Fetches a real Multiple Sequence Alignment (`.a3m`) for a protein sequence
 * from a ColabFold MMseqs2 API server.
 */
export async function fetchColabfoldMsa(
	sequence: string,
	options: { baseUrl?: string; pollIntervalMs?: number; maxWaitMs?: number } = {},
): Promise<string> {
	const base = (options.baseUrl ?? DEFAULT_COLABFOLD_MSA_URL).replace(/\/+$/, "");
	const pollIntervalMs = options.pollIntervalMs ?? 3000;
	const maxWaitMs = options.maxWaitMs ?? 90_000;

	const form = new URLSearchParams({
		q: `>query\n${sequence}\n`,
		mode: "all",
	});
	const ticketRes = await fetch(`${base}/ticket/msa`, {
		method: "POST",
		headers: { "Content-Type": "application/x-www-form-urlencoded" },
		body: form.toString(),
	});
	if (!ticketRes.ok) {
		throw new Error(`MSA server rejected the request (HTTP ${ticketRes.status}).`);
	}
	const ticket = (await ticketRes.json()) as { id?: string; status?: string };
	if (!ticket.id) throw new Error("MSA server did not return a ticket ID.");

	const started = Date.now();
	let status = ticket.status ?? "PENDING";
	while (status === "PENDING" || status === "RUNNING" || status === "UNKNOWN") {
		if (Date.now() - started > maxWaitMs) {
			throw new Error("MSA server timed out while building the alignment.");
		}
		await new Promise((r) => setTimeout(r, pollIntervalMs));
		const pollRes = await fetch(`${base}/ticket/${encodeURIComponent(ticket.id)}`);
		if (!pollRes.ok) throw new Error(`MSA server status check failed (HTTP ${pollRes.status}).`);
		const pollJson = (await pollRes.json()) as { status?: string };
		status = pollJson.status ?? "ERROR";
	}
	if (status !== "COMPLETE") {
		throw new Error(`MSA server failed with status ${status}.`);
	}

	const dlRes = await fetch(`${base}/result/download/${encodeURIComponent(ticket.id)}`);
	if (!dlRes.ok) throw new Error(`Could not download MSA archive (HTTP ${dlRes.status}).`);
	const gzBytes = new Uint8Array(await dlRes.arrayBuffer());
	const tarBytes = await gunzip(gzBytes);
	const a3m = extractA3mFromTar(tarBytes);
	if (!a3m || !a3m.trim()) {
		throw new Error("MSA archive did not contain an .a3m alignment.");
	}
	return a3m.replace(/\0/g, "");
}
