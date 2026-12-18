import { expect, test } from "bun:test";
import { buildJobArchive, buildResultBundle, crc32, createZip, weightLines } from "./zip";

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
	expect(content).not.toContain("Weights SHA-256");
	expect(content).not.toContain("fold-server: ");
});

test("buildResultBundle records server version, engine package and weight pins when present", () => {
	const provenance = {
		model: "boltz2" as const,
		backend: "fold-server" as const,
		timestamp: "2026-01-01T00:00:00Z",
		msaMode: "single" as const,
		serverVersion: "0.9.0",
		enginePackage: "boltz==2.2.1",
		modelRevision: "boltz-community/boltz-2@abc",
		weightsSha256: { "boltz2_conf.ckpt": "f00", "boltz2_aff.ckpt": "ba5" },
	};
	const content = new TextDecoder("latin1").decode(
		buildResultBundle({ name: "t", models: [{ index: 0, format: "cif", text: "data_t" }], provenance }),
	);
	expect(content).toContain("fold-server: 0.9.0");
	expect(content).toContain("Engine package: boltz==2.2.1");
	expect(content).toContain("Model revision: boltz-community/boltz-2@abc");
	expect(content).toContain("Weights SHA-256 (boltz2_aff.ckpt): ba5\nWeights SHA-256 (boltz2_conf.ckpt): f00");
	expect(content).toContain('"weightsSha256"');
});

test("weightLines ignores missing or malformed digests", () => {
	expect(weightLines(undefined)).toEqual([]);
	expect(weightLines(["a"])).toEqual([]);
	expect(weightLines("abc")).toEqual([]);
	expect(weightLines({ "b.ckpt": "2", "a.ckpt": "1", bad: 3 })).toEqual(["Weights SHA-256 (a.ckpt): 1", "Weights SHA-256 (b.ckpt): 2"]);
});

test("buildJobArchive falls back to single model and sanitizes download names", () => {
	const single = buildJobArchive({ id: "j1", name: "  My: Complex/1 " }, { text: "data_x", format: "cif" });
	expect(single.safeName).toBe("My_Complex_1");
	expect(single.modelCount).toBe(1);
	expect(new TextDecoder().decode(single.zip)).toContain("My_Complex_1_model_0.cif");

	const emptyName = buildJobArchive({ id: "j2", name: "   " }, { text: "ATOM", format: "pdb", models: [{ index: 0, text: "A", format: "pdb" }, { index: 1, text: "B", format: "pdb" }] });
	expect(emptyName.safeName).toBe("j2");
	expect(emptyName.modelCount).toBe(2);
});
