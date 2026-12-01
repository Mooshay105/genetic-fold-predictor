import { expect, test } from "bun:test";
import { deflateRawSync } from "node:zlib";
import { crc32, createZip } from "../../utils/zip";
import { npyToMatrix, parseNpy, parseNpz } from "./npz";

function makeNpyFloat32(shape: number[], values: number[]): Uint8Array {
	const shapeStr = shape.length === 1 ? `(${shape[0]},)` : `(${shape.join(", ")})`;
	let header = `{'descr': '<f4', 'fortran_order': False, 'shape': ${shapeStr}, }`;
	// Total preamble (10 bytes) + header + \n must be divisible by 64
	while ((10 + header.length + 1) % 64 !== 0) header += " ";
	header += "\n";
	const headerBytes = new TextEncoder().encode(header);
	const out = new Uint8Array(10 + headerBytes.length + values.length * 4);
	// Magic \x93NUMPY v1.0
	out[0] = 0x93;
	out.set(new TextEncoder().encode("NUMPY"), 1);
	out[6] = 1;
	out[7] = 0;
	const view = new DataView(out.buffer);
	view.setUint16(8, headerBytes.length, true);
	out.set(headerBytes, 10);
	const dataStart = 10 + headerBytes.length;
	for (let i = 0; i < values.length; i++) {
		view.setFloat32(dataStart + i * 4, values[i], true);
	}
	return out;
}

function makeDeflatedZip(name: string, payload: Uint8Array): Uint8Array {
	const nameBytes = new TextEncoder().encode(name);
	const compressed = new Uint8Array(deflateRawSync(payload));
	const checksum = crc32(payload);
	const local = new Uint8Array(30 + nameBytes.length + compressed.length);
	const lv = new DataView(local.buffer);
	lv.setUint32(0, 0x04034b50, true);
	lv.setUint16(4, 20, true);
	lv.setUint16(8, 8, true); // DEFLATE
	lv.setUint32(14, checksum, true);
	lv.setUint32(18, compressed.length, true);
	lv.setUint32(22, payload.length, true);
	lv.setUint16(26, nameBytes.length, true);
	local.set(nameBytes, 30);
	local.set(compressed, 30 + nameBytes.length);

	const central = new Uint8Array(46 + nameBytes.length);
	const cv = new DataView(central.buffer);
	cv.setUint32(0, 0x02014b50, true);
	cv.setUint16(4, 20, true);
	cv.setUint16(6, 20, true);
	cv.setUint16(10, 8, true);
	cv.setUint32(16, checksum, true);
	cv.setUint32(20, compressed.length, true);
	cv.setUint32(24, payload.length, true);
	cv.setUint16(28, nameBytes.length, true);
	cv.setUint32(42, 0, true);
	central.set(nameBytes, 46);

	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, 1, true);
	ev.setUint16(10, 1, true);
	ev.setUint32(12, central.length, true);
	ev.setUint32(16, local.length, true);

	const out = new Uint8Array(local.length + central.length + eocd.length);
	out.set(local, 0);
	out.set(central, local.length);
	out.set(eocd, local.length + central.length);
	return out;
}

test("parseNpy decodes 2D float32 arrays and npyToMatrix reshapes to rows", () => {
	const npy = makeNpyFloat32([2, 3], [1.5, 2.5, 3.5, 4.5, 5.5, 6.5]);
	const parsed = parseNpy(npy);
	expect(parsed.shape).toEqual([2, 3]);
	expect(npyToMatrix(parsed)).toEqual([
		[1.5, 2.5, 3.5],
		[4.5, 5.5, 6.5],
	]);
});

test("parseNpz reads both stored and deflated .npy entries", () => {
	const npy = makeNpyFloat32([2, 2], [0.5, 4.25, 3.75, 0.25]);
	const stored = createZip([{ name: "pae.npy", data: npy }]);
	const fromStored = parseNpz(stored);
	expect(Object.keys(fromStored)).toEqual(["pae"]);
	expect(npyToMatrix(fromStored.pae)).toEqual([
		[0.5, 4.25],
		[3.75, 0.25],
	]);

	const deflated = makeDeflatedZip("pae.npy", npy);
	const fromDeflated = parseNpz(deflated);
	expect(npyToMatrix(fromDeflated.pae)).toEqual([
		[0.5, 4.25],
		[3.75, 0.25],
	]);
});
