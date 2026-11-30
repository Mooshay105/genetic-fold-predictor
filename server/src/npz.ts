import { inflateRawSync } from "node:zlib";

/** Decoded NumPy numeric array. */
export type NpyArray = {
	/** Array dimensions, e.g. `[N, N]` for a 2D PAE matrix. */
	shape: number[];
	/** Flat row-major numeric values. */
	data: Float64Array;
};

/** Decodes an IEEE-754 binary16 (float16) 16-bit integer to a JS number. */
function float16ToNumber(bits: number): number {
	const sign = bits & 0x8000 ? -1 : 1;
	const exp = (bits >>> 10) & 0x1f;
	const frac = bits & 0x03ff;
	if (exp === 0) return sign * 2 ** -14 * (frac / 1024);
	if (exp === 0x1f) return frac === 0 ? sign * Infinity : Number.NaN;
	return sign * 2 ** (exp - 15) * (1 + frac / 1024);
}

/**
 * Parses a NumPy `.npy` binary buffer (v1.0, v2.0, v3.0; little-endian float16/float32/float64).
 */
export function parseNpy(buf: Uint8Array): NpyArray {
	if (buf.length < 10 || buf[0] !== 0x93 || buf[1] !== 0x4e || buf[2] !== 0x55 || buf[3] !== 0x4d || buf[4] !== 0x50 || buf[5] !== 0x59) {
		throw new Error("not a valid .npy file");
	}
	const major = buf[6];
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	const headerLen = major >= 2 ? view.getUint32(8, true) : view.getUint16(8, true);
	const headerStart = major >= 2 ? 12 : 10;
	const dataStart = headerStart + headerLen;
	const header = new TextDecoder().decode(buf.subarray(headerStart, dataStart));

	const descrMatch = /'descr'\s*:\s*'([^']+)'/.exec(header);
	const shapeMatch = /'shape'\s*:\s*\(([^)]*)\)/.exec(header);
	if (!descrMatch || !shapeMatch) throw new Error("malformed .npy header");

	const descr = descrMatch[1];
	const shape = shapeMatch[1]
		.split(",")
		.map((s) => s.trim())
		.filter(Boolean)
		.map((s) => Number.parseInt(s, 10));
	const total = shape.reduce((prod, dim) => prod * dim, 1);
	const data = new Float64Array(total);
	const little = !descr.startsWith(">");
	const kind = descr.replace(/^[<>|=]/, "");

	if (kind === "f4") {
		for (let i = 0; i < total; i++) data[i] = view.getFloat32(dataStart + i * 4, little);
	} else if (kind === "f8") {
		for (let i = 0; i < total; i++) data[i] = view.getFloat64(dataStart + i * 8, little);
	} else if (kind === "f2") {
		for (let i = 0; i < total; i++) data[i] = float16ToNumber(view.getUint16(dataStart + i * 2, little));
	} else {
		throw new Error(`unsupported .npy dtype: ${descr}`);
	}
	return { shape, data };
}

/**
 * Extracts and parses all `.npy` arrays inside a NumPy `.npz` (ZIP) archive.
 * Supports stored (method 0) and deflated (method 8) entries via `node:zlib`.
 */
export function parseNpz(buf: Uint8Array): Record<string, NpyArray> {
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	const decoder = new TextDecoder();
	const result: Record<string, NpyArray> = {};

	// Locate End of Central Directory (EOCD)
	let eocd = -1;
	for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) {
		if (view.getUint32(i, true) === 0x06054b50) {
			eocd = i;
			break;
		}
	}
	if (eocd === -1) throw new Error("not a valid .npz archive");

	const entryCount = view.getUint16(eocd + 10, true);
	let pos = view.getUint32(eocd + 16, true);

	for (let idx = 0; idx < entryCount; idx++) {
		if (pos + 46 > buf.length || view.getUint32(pos, true) !== 0x02014b50) break;
		const method = view.getUint16(pos + 10, true);
		const compSize = view.getUint32(pos + 20, true);
		const nameLen = view.getUint16(pos + 28, true);
		const extraLen = view.getUint16(pos + 30, true);
		const commentLen = view.getUint16(pos + 32, true);
		const localOffset = view.getUint32(pos + 42, true);
		const name = decoder.decode(buf.subarray(pos + 46, pos + 46 + nameLen));
		pos += 46 + nameLen + extraLen + commentLen;

		if (!name.endsWith(".npy")) continue;
		if (localOffset + 30 > buf.length || view.getUint32(localOffset, true) !== 0x04034b50) continue;
		const localNameLen = view.getUint16(localOffset + 26, true);
		const localExtraLen = view.getUint16(localOffset + 28, true);
		const dataStart = localOffset + 30 + localNameLen + localExtraLen;
		const compressed = buf.subarray(dataStart, dataStart + compSize);
		const raw = method === 0 ? compressed : method === 8 ? new Uint8Array(inflateRawSync(compressed)) : null;
		if (!raw) continue;
		const key = name.slice(0, -4);
		result[key] = parseNpy(raw);
	}
	return result;
}

/**
 * Converts a 2D `NpyArray` into a nested `number[][]` matrix (rounded to 2 decimal places).
 */
export function npyToMatrix(arr: NpyArray): number[][] | undefined {
	if (arr.shape.length !== 2) return undefined;
	const [rows, cols] = arr.shape;
	if (rows <= 0 || cols <= 0) return undefined;
	const out: number[][] = [];
	for (let r = 0; r < rows; r++) {
		const row: number[] = [];
		const base = r * cols;
		for (let c = 0; c < cols; c++) {
			row.push(Math.round(arr.data[base + c] * 100) / 100);
		}
		out.push(row);
	}
	return out;
}
