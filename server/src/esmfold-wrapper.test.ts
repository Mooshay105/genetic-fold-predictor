import { describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { canRun } from "./config";
import { ESMFOLD_HF_BIN, ESMFOLD_HF_MODEL, ESMFOLD_HF_REVISION, ESMFOLD_HF_SOURCE, esmfoldWrapperScript } from "./esmfold-wrapper";

const PROBE = `
import json, sys
source = open(sys.argv[1]).read()
scope = {"__name__": "esmfold_hf"}
exec(compile(source, "esmfold-hf", "exec"), scope)
order = {aa: i for i, aa in enumerate("ARNDCQEGHILKMFPSTWYVX")}
print(json.dumps({
    "single": scope["encode"]("MKV", order),
    "pair": scope["encode"]("MK:VA", order),
    "fasta": scope["read_fasta"](sys.argv[2]),
}))
`;

describe("esmfold-wrapper", () => {
	test("esmfoldWrapperScript puts the venv's Python in the shebang and keeps esm-fold's flags", () => {
		const script = esmfoldWrapperScript("/data/engines/esmfold/bin/python");
		expect(script.split("\n")[0]).toBe("#!/data/engines/esmfold/bin/python");
		expect(script).toContain(`MODEL_ID = "${ESMFOLD_HF_MODEL}"`);
		expect(ESMFOLD_HF_MODEL).toBe("facebook/esmfold_v1");
		expect(ESMFOLD_HF_REVISION).toMatch(/^[0-9a-f]{40}$/);
		expect(script).toContain('from_pretrained(MODEL_ID, revision="' + ESMFOLD_HF_REVISION + '")');
		for (const flag of ['"-i"', '"-o"', '"--num-recycles"', '"--cpu-only"', '"--version"']) expect(script).toContain(flag);
		expect(script).toContain(`prog="${ESMFOLD_HF_BIN}"`);
		expect(ESMFOLD_HF_SOURCE).not.toMatch(/^\s*#/m);
	});

	test.skipIf(!canRun("python3"))("encode joins chains with ESM's linker and residue offset, and read_fasta keeps the first header word", () => {
		const dir = mkdtempSync(join(tmpdir(), "esmfold-wrapper-test-"));
		try {
			const source = join(dir, "esmfold_hf.py");
			const fasta = join(dir, "in.fasta");
			const probe = join(dir, "probe.py");
			writeFileSync(source, ESMFOLD_HF_SOURCE);
			writeFileSync(fasta, ">job1 extra words\nMK\nV\n\n>../evil\nAA\n");
			writeFileSync(probe, PROBE);
			const res = spawnSync("python3", ["-I", probe, source, fasta], { encoding: "utf8" });
			expect(res.stderr).toBe("");
			const out = JSON.parse(res.stdout);
			expect(out.single).toEqual([[12, 11, 19], [0, 1, 2], [1, 1, 1], [0, 0, 0]]);
			const [aatype, residx, keep, chains] = out.pair as number[][];
			expect(aatype).toHaveLength(2 + 25 + 2);
			expect(aatype.slice(2, 27).every((aa) => aa === 7)).toBe(true);
			expect(residx.slice(0, 3)).toEqual([0, 1, 2]);
			expect(residx[26]).toBe(26);
			expect(residx.slice(27)).toEqual([27 + 512, 28 + 512]);
			expect(keep.filter((k) => k === 1)).toHaveLength(4);
			expect(keep.slice(2, 27).every((k) => k === 0)).toBe(true);
			expect(chains.slice(0, 27).every((c) => c === 0)).toBe(true);
			expect(chains.slice(27)).toEqual([1, 1]);
			expect(out.fasta).toEqual([
				["job1", "MKV"],
				["evil", "AA"],
			]);
		} finally {
			rmSync(dir, { recursive: true, force: true });
		}
	});
});
