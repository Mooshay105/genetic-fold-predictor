import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TagRef, parseTagLines, planRelease, planToEnv } from "./release";

const tag = (version: string, sha: string): TagRef => ({ ref: `refs/tags/fold-server-v${version}`, sha });

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-release-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

test("continues from the highest release, ignoring gaps", () => {
	const tags = [tag("0.2.2", "aaa"), tag("0.2.4", "bbb")];
	expect(planRelease("0.2.0", tags, "ccc")).toEqual({ version: "0.2.5", existingTag: null });
});

test("compares patches as numbers, not text", () => {
	const tags = [tag("0.2.9", "a"), tag("0.2.10", "b"), tag("0.2.2", "c")];
	expect(planRelease("0.2.0", tags, "d").version).toBe("0.2.11");
});

test("starts a new minor at 1, above the package version source builds report", () => {
	expect(planRelease("0.3.0", [tag("0.2.7", "a")], "b").version).toBe("0.3.1");
	expect(planRelease("0.2.0", [], "a").version).toBe("0.2.1");
});

test("keeps the version of a commit that is already released, so re-runs publish nothing", () => {
	const tags = [tag("0.2.4", "bbb"), tag("0.2.5", "ccc")];
	expect(planRelease("0.2.0", tags, "bbb")).toEqual({ version: "0.2.4", existingTag: "fold-server-v0.2.4" });
});

test("ignores tags that are not plain fold-server releases", () => {
	const tags = [
		tag("0.2.3", "a"),
		tag("0.2.99-rc1", "b"),
		{ ref: "refs/tags/v0.2.50", sha: "c" },
		{ ref: "refs/tags/other-0.2.40", sha: "d" },
	];
	expect(planRelease("0.2.0", tags, "e").version).toBe("0.2.4");
	expect(planRelease("0.2.0", tags, "c").existingTag).toBeNull();
});

test("reads one tag per line and rejects anything else", () => {
	expect(parseTagLines('{"ref":"refs/tags/fold-server-v0.2.2","sha":"aaa"}\n\n{"ref":"refs/tags/x","sha":"b"}\n')).toEqual([
		{ ref: "refs/tags/fold-server-v0.2.2", sha: "aaa" },
		{ ref: "refs/tags/x", sha: "b" },
	]);
	expect(parseTagLines("")).toEqual([]);
	expect(() => parseTagLines('{"ref":"refs/tags/x"}')).toThrow("Not a tag line");
});

test("writes GITHUB_ENV lines", () => {
	expect(planToEnv({ version: "0.2.5", existingTag: null })).toBe("VERSION=0.2.5\nEXISTING_TAG=\n");
	expect(planToEnv({ version: "0.2.4", existingTag: "fold-server-v0.2.4" })).toBe("VERSION=0.2.4\nEXISTING_TAG=fold-server-v0.2.4\n");
});

test("runs as a script the way the release workflow calls it", () => {
	const tags = join(dir, "tags.jsonl");
	writeFileSync(tags, '{"ref":"refs/tags/fold-server-v0.2.2","sha":"aaa"}\n{"ref":"refs/tags/fold-server-v0.2.4","sha":"bbb"}\n');
	const script = join(import.meta.dir, "release.ts");
	const fresh = spawnSync(process.execPath, [script, tags], { encoding: "utf8", env: { ...process.env, GITHUB_SHA: "ccc" } });
	expect(fresh.status).toBe(0);
	expect(fresh.stdout).toMatch(/^VERSION=\d+\.\d+\.\d+\nEXISTING_TAG=\n$/);
	const rerun = spawnSync(process.execPath, [script, tags], { encoding: "utf8", env: { ...process.env, GITHUB_SHA: "bbb" } });
	expect(rerun.stdout).toBe("VERSION=0.2.4\nEXISTING_TAG=fold-server-v0.2.4\n");
	const missing = spawnSync(process.execPath, [script], { encoding: "utf8", env: { ...process.env, GITHUB_SHA: "" } });
	expect(missing.status).toBe(2);
});
