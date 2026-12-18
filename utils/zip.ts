import { RunProvenance, StructureModel } from "./types";

/** One entry to pack into a ZIP archive. */
export type ZipEntry = {
	/** Relative file path inside the ZIP archive (forward slashes). */
	name: string;
	/** File bytes or UTF-8 string. */
	data: string | Uint8Array;
};

const CRC_TABLE = (() => {
	const table = new Uint32Array(256);
	for (let i = 0; i < 256; i++) {
		let c = i;
		for (let k = 0; k < 8; k++) {
			c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		}
		table[i] = c >>> 0;
	}
	return table;
})();

/** Standard IEEE 802.3 CRC-32 checksum. */
export function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (let i = 0; i < bytes.length; i++) {
		crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

const encoder = new TextEncoder();

function toBytes(data: string | Uint8Array): Uint8Array {
	return typeof data === "string" ? encoder.encode(data) : data;
}

/**
 * Creates a standards-compliant ZIP archive (store method, zero dependencies)
 * that works identically in browsers, Bun, and Node.
 */
export function createZip(entries: ZipEntry[]): Uint8Array {
	const localChunks: Uint8Array[] = [];
	const centralChunks: Uint8Array[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBytes = encoder.encode(entry.name.replace(/^\/+/, ""));
		const dataBytes = toBytes(entry.data);
		const crc = crc32(dataBytes);
		const size = dataBytes.length;

		// Local file header (30 bytes + name)
		const local = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(local.buffer);
		lv.setUint32(0, 0x04034b50, true); // signature
		lv.setUint16(4, 20, true); // version needed
		lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
		lv.setUint16(8, 0, true); // compression: store
		lv.setUint16(10, 0, true); // mod time
		lv.setUint16(12, 0x5421, true); // mod date
		lv.setUint32(14, crc, true);
		lv.setUint32(18, size, true);
		lv.setUint32(22, size, true);
		lv.setUint16(26, nameBytes.length, true);
		lv.setUint16(28, 0, true);
		local.set(nameBytes, 30);

		localChunks.push(local, dataBytes);

		// Central directory header (46 bytes + name)
		const central = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(central.buffer);
		cv.setUint32(0, 0x02014b50, true); // signature
		cv.setUint16(4, 20, true); // version made by
		cv.setUint16(6, 20, true); // version needed
		cv.setUint16(8, 0x0800, true); // UTF-8 flag
		cv.setUint16(10, 0, true); // store
		cv.setUint16(12, 0, true);
		cv.setUint16(14, 0x5421, true);
		cv.setUint32(16, crc, true);
		cv.setUint32(20, size, true);
		cv.setUint32(24, size, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint16(30, 0, true);
		cv.setUint16(32, 0, true);
		cv.setUint16(34, 0, true);
		cv.setUint16(36, 0, true);
		cv.setUint32(38, 0, true);
		cv.setUint32(42, offset, true);
		central.set(nameBytes, 46);
		centralChunks.push(central);

		offset += local.length + dataBytes.length;
	}

	const centralSize = centralChunks.reduce((sum, c) => sum + c.length, 0);
	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(4, 0, true);
	ev.setUint16(6, 0, true);
	ev.setUint16(8, entries.length, true);
	ev.setUint16(10, entries.length, true);
	ev.setUint32(12, centralSize, true);
	ev.setUint32(16, offset, true);
	ev.setUint16(20, 0, true);

	const totalSize = offset + centralSize + eocd.length;
	const out = new Uint8Array(totalSize);
	let pos = 0;
	for (const chunk of [...localChunks, ...centralChunks, eocd]) {
		out.set(chunk, pos);
		pos += chunk.length;
	}
	return out;
}

/**
 * Lists checkpoint digests for the bundle README, skipping anything that is not a string pair.
 * @param weights SHA-256 digests by checkpoint file name, as recorded in provenance; may be missing.
 * @returns One `Weights SHA-256` line per checkpoint, sorted by file name.
 */
export function weightLines(weights: unknown): string[] {
	if (!weights || typeof weights !== "object" || Array.isArray(weights)) return [];
	return Object.entries(weights)
		.filter((entry): entry is [string, string] => typeof entry[1] === "string")
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([file, digest]) => `Weights SHA-256 (${file}): ${digest}`);
}

/**
 * Builds a complete scientific reproducibility ZIP bundle for a prediction result:
 * all ranked coordinate models, confidence metrics, PAE matrices, Boltz input YAML,
 * and provenance metadata.
 */
export function buildResultBundle(params: {
	name: string;
	models: StructureModel[];
	yaml?: string;
	provenance?: RunProvenance;
}): Uint8Array {
	const safe = params.name.trim().replace(/[\\/:*?"<>|\s]+/g, "_") || "prediction";
	const entries: ZipEntry[] = [];

	for (const model of params.models) {
		const prefix = `${safe}_model_${model.index}`;
		entries.push({ name: `${prefix}.${model.format}`, data: model.text });
		if (model.confidence) {
			const { pae, ...summary } = model.confidence;
			entries.push({
				name: `${prefix}_confidence.json`,
				data: `${JSON.stringify(summary, null, 2)}\n`,
			});
			if (pae && pae.length > 0) {
				entries.push({
					name: `${prefix}_pae.json`,
					data: JSON.stringify({ size: model.confidence.paeSize ?? pae.length, pae }),
				});
			}
		}
	}

	if (params.yaml) {
		entries.push({ name: "input.yaml", data: params.yaml });
	}
	if (params.provenance) {
		entries.push({
			name: "provenance.json",
			data: `${JSON.stringify(params.provenance, null, 2)}\n`,
		});
	}

	const top = params.models[0]?.confidence;
	const readmeLines = [
		`Protein Fold Predictor — Reproducibility Bundle`,
		`Target: ${params.name}`,
		`Models: ${params.models.length}`,
		...(params.provenance
			? [
					`Engine: ${params.provenance.model} (${params.provenance.backend})`,
					...(params.provenance.engineVersion ? [`Version: ${params.provenance.engineVersion}`] : []),
					...(params.provenance.enginePackage ? [`Engine package: ${params.provenance.enginePackage}`] : []),
					...(params.provenance.serverVersion ? [`fold-server: ${params.provenance.serverVersion}`] : []),
					...(params.provenance.modelRevision ? [`Model revision: ${params.provenance.modelRevision}`] : []),
					...weightLines(params.provenance.weightsSha256),
					`MSA mode: ${params.provenance.msaMode}`,
					`Completed: ${params.provenance.timestamp}`,
				]
			: []),
		...(top
			? [
					"",
					"Top-ranked model metrics:",
					...(top.complexPlddt !== undefined ? [`  Mean pLDDT: ${top.complexPlddt.toFixed(1)}`] : []),
					...(top.ptm !== undefined ? [`  pTM: ${top.ptm.toFixed(3)}`] : []),
					...(top.iptm !== undefined ? [`  ipTM: ${top.iptm.toFixed(3)}`] : []),
					...(top.confidenceScore !== undefined ? [`  Confidence score: ${top.confidenceScore.toFixed(3)}`] : []),
					...(top.affinity?.predValue !== undefined ? [`  Affinity pred_value: ${top.affinity.predValue.toFixed(3)}`] : []),
					...(top.affinity?.probabilityBinary !== undefined ? [`  Binder probability: ${(top.affinity.probabilityBinary * 100).toFixed(1)}%`] : []),
				]
			: []),
	];
	entries.push({ name: "README.txt", data: `${readmeLines.join("\n")}\n` });

	return createZip(entries);
}

/**
 * Packages a stored fold-server job bundle into a ZIP archive and safe filename.
 * @param job Job identity and display name.
 * @param bundle Stored structure bundle.
 * @returns ZIP bytes, download filename without extension, and model count.
 */
export function buildJobArchive(
	job: { id: string; name: string },
	bundle: { text: string; format: "pdb" | "cif"; confidence?: StructureModel["confidence"]; models?: StructureModel[]; yaml?: string; provenance?: RunProvenance },
): { zip: Uint8Array; safeName: string; modelCount: number } {
	const models: StructureModel[] =
		bundle.models && bundle.models.length > 0
			? bundle.models
			: [{ index: 0, text: bundle.text, format: bundle.format, confidence: bundle.confidence }];
	const zip = buildResultBundle({
		name: job.name,
		models,
		yaml: bundle.yaml,
		provenance: bundle.provenance,
	});
	const safeName = job.name.trim().replace(/[\\/:*?"<>|\s]+/g, "_") || job.id;
	return { zip, safeName, modelCount: models.length };
}
