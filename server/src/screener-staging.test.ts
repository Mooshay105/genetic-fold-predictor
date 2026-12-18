import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { chmodSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { stageScreenerFiles } from "./screener-staging";

const file = { name: "fixture", version: "1.0.0", bytes: 4, sha256: createHash("sha256").update("test").digest("hex") };
const roots: string[] = [];

function fixture() {
	const root = mkdtempSync(join(tmpdir(), "staging-"));
	roots.push(root);
	const options = {
		root, skip: false, progress: () => {}, manifest: [file],
		async *source() {
			yield Buffer.from("te");
			yield Buffer.from("st");
		},
	};
	const pointer = () => JSON.parse(readFileSync(join(root, "current.json"), "utf8"));
	return { root, options, pointer };
}

afterEach(() => {
	for (const root of roots.splice(0)) rmSync(root, { force: true, recursive: true });
});

test("staging verifies the stored bytes on reuse and repairs damage without overwriting the old bundle", async () => {
	const { root, options, pointer } = fixture();
	expect(await stageScreenerFiles(options)).toBe("updated");
	const first = pointer();
	expect(first.files).toEqual([file]);
	const path = join(root, first.directory, file.name);
	expect(statSync(path).mode & 0o777).toBe(0o600);
	expect(readFileSync(path, "utf8")).toBe("test");
	expect(await stageScreenerFiles({ ...options, source: () => { throw new Error("unexpected download"); } })).toBe("current");
	writeFileSync(path, "xxxx");
	expect(await stageScreenerFiles(options)).toBe("updated");
	expect(pointer().directory).not.toBe(first.directory);
	expect(readFileSync(path, "utf8")).toBe("xxxx");
});

test("interrupted and invalid upgrades preserve the last verified pointer and remove partial files", async () => {
	const { options, root, pointer } = fixture();
	await stageScreenerFiles(options);
	const before = pointer();
	const contents = readdirSync(root).sort();
	for (const value of ["partial", "oversize", "corrupt", "interrupted"]) {
		await expect(stageScreenerFiles({
			...options, manifest: [file, { ...file, name: "other" }],
			async *source(artifact) {
				if (artifact.name === file.name) yield Buffer.from("test");
				else {
					yield Buffer.from("te");
					if (value === "interrupted") throw new Error("interrupted");
					if (value === "oversize") yield Buffer.from("sts");
					if (value === "corrupt") yield Buffer.from("xx");
				}
			},
		})).rejects.toThrow();
		expect(pointer()).toEqual(before);
		expect(readdirSync(root).sort()).toEqual(contents);
	}
});

test("skip, missing pins, collisions, low space and a shared root never request bytes", async () => {
	const { root, options } = fixture();
	const base = { ...options, source: () => { throw new Error("unexpected download"); } };
	expect(await stageScreenerFiles({ ...base, skip: true })).toBe("skipped");
	expect(await stageScreenerFiles({ ...base, manifest: [] })).toBe("unconfigured");
	await expect(stageScreenerFiles({ ...base, manifest: [file, { ...file, name: "Fixture" }] })).rejects.toThrow("Invalid");
	await expect(stageScreenerFiles({ ...base, manifest: [{ ...file, bytes: Number.MAX_SAFE_INTEGER }] })).rejects.toThrow("space");
	chmodSync(root, 0o755);
	await expect(stageScreenerFiles(base)).rejects.toThrow("private");
	expect(readdirSync(root)).toEqual([]);
});
