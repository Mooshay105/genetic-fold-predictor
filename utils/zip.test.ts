import { expect, test } from "bun:test";
import { buildResultBundle, crc32, createZip } from "./zip";

test("crc32 matches standard IEEE 802.3 check value", () => {
	const bytes = new TextEncoder().encode("123456789");
	expect(crc32(bytes)).toBe(0xcbf43926);
});

test("createZip writes valid PKZIP entries with local headers and EOCD", () => {
	const zip = createZip([
		{ name: "hello.txt", data: "hello world" },
		{ name: "nested/data.json", data: '{"ok":true}' },
	]);
	// Local file header signature PK\x03\x04
	expect(zip[0]).toBe(0x50);
	expect(zip[1]).toBe(0x4b);
	expect(zip[2]).toBe(0x03);
	expect(zip[3]).toBe(0x04);
	// End of central directory signature PK\x05\x06 near the end
	const text = new TextDecoder("latin1").decode(zip);
	expect(text).toContain("hello.txt");
	expect(text).toContain("nested/data.json");
	expect(text).toContain("hello world");
	expect(text).toContain("PK\x05\x06");
});

test("buildResultBundle packages models, confidence, PAE, YAML, provenance and README", () => {
	const bytes = buildResultBundle({
		name: "kinase/test",
		models: [
			{
				index: 0,
				format: "cif",
				text: "data_model_0",
				confidence: { ptm: 0.9, iptm: 0.85, pae: [[0, 2], [2, 0]] },
			},
			{
				index: 1,
				format: "cif",
				text: "data_model_1",
				confidence: { ptm: 0.82 },
			},
		],
		yaml: "version: 1\nsequences: []\n",
		provenance: {
			model: "boltz2",
			backend: "fold-server",
			timestamp: "2026-01-01T00:00:00Z",
			msaMode: "server",
		},
	});
	const content = new TextDecoder("latin1").decode(bytes);
	expect(content).toContain("kinase_test_model_0.cif");
	expect(content).toContain("kinase_test_model_1.cif");
	expect(content).toContain("kinase_test_model_0_confidence.json");
	expect(content).toContain("kinase_test_model_0_pae.json");
	expect(content).toContain("input.yaml");
	expect(content).toContain("provenance.json");
	expect(content).toContain("README.txt");
});
