import { expect, test } from "bun:test";
import { countMsaSequences, parseCustomMsa } from "./msa";

test("countMsaSequences and parseCustomMsa handle A3M and CSV formats", () => {
	const a3m = ">query\nMGREE\n>hit1\nMGRDE\n";
	expect(countMsaSequences(a3m, "a3m")).toBe(2);
	const parsedA3m = parseCustomMsa(a3m, "test.a3m");
	expect(parsedA3m.ok).toBe(true);
	if (parsedA3m.ok) {
		expect(parsedA3m.msa.format).toBe("a3m");
		expect(parsedA3m.depth).toBe(2);
	}

	const csv = "key,sequence\n-1,MGREE\n0,MGRDE\n1,MGRQE\n";
	expect(countMsaSequences(csv, "csv")).toBe(3);
	const parsedCsv = parseCustomMsa(csv, "align.csv");
	expect(parsedCsv.ok).toBe(true);
	if (parsedCsv.ok) {
		expect(parsedCsv.msa.format).toBe("csv");
		expect(parsedCsv.depth).toBe(3);
	}

	expect(parseCustomMsa("not valid", "file.txt").ok).toBe(false);
});
