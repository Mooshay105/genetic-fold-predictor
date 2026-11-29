import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { TagRef, emergencyFromCommit, parseTagLines, planRelease, planToEnv, releaseNotes } from "./release";
import { emergencyFromNotes } from "./update";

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
	expect(planRelease("0.2.0", tags, "ccc", "ccc")).toEqual({ version: "0.2.5", existingTag: null, publish: true, skipReason: "" });
});

test("compares patches as numbers, not text", () => {
	const tags = [tag("0.2.9", "a"), tag("0.2.10", "b"), tag("0.2.2", "c")];
	expect(planRelease("0.2.0", tags, "d", "d").version).toBe("0.2.11");
});

test("starts a new minor at 1, above the package version source builds report", () => {
	expect(planRelease("0.3.0", [tag("0.2.7", "a")], "b", "b").version).toBe("0.3.1");
	expect(planRelease("0.2.0", [], "a", "a").version).toBe("0.2.1");
});

test("keeps the version of a commit that is already released, so re-runs publish nothing", () => {
	const tags = [tag("0.2.4", "bbb"), tag("0.2.5", "ccc")];
	expect(planRelease("0.2.0", tags, "bbb", "ccc")).toMatchObject({ version: "0.2.4", existingTag: "fold-server-v0.2.4", publish: false });
});

test("never publishes a commit that is no longer the tip of main", () => {
	const tags = [tag("0.2.5", "new")];
	const plan = planRelease("0.2.0", tags, "old", "new");
	expect(plan.publish).toBe(false);
	expect(plan.existingTag).toBeNull();
	expect(plan.skipReason).toContain("not the tip of main");
	expect(planRelease("0.2.0", tags, "newer", "newer").publish).toBe(true);
});

test("ignores tags that are not plain fold-server releases", () => {
	const tags = [
		tag("0.2.3", "a"),
		tag("0.2.99-rc1", "b"),
		{ ref: "refs/tags/v0.2.50", sha: "c" },
		{ ref: "refs/tags/other-0.2.40", sha: "d" },
	];
	expect(planRelease("0.2.0", tags, "e", "e").version).toBe("0.2.4");
	expect(planRelease("0.2.0", tags, "c", "c").existingTag).toBeNull();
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
	expect(planToEnv({ version: "0.2.5", existingTag: null, publish: true, skipReason: "" })).toBe(
		"VERSION=0.2.5\nEXISTING_TAG=\nPUBLISH=true\nEMERGENCY=0\n",
	);
	expect(planToEnv({ version: "0.2.4", existingTag: "fold-server-v0.2.4", publish: false, skipReason: "x" }, 1)).toBe(
		"VERSION=0.2.4\nEXISTING_TAG=fold-server-v0.2.4\nPUBLISH=false\nEMERGENCY=1\n",
	);
});

test("reads the emergency level from a commit trailer or a pull request label", () => {
	expect(emergencyFromCommit("fix: close a hole (#12)\n\nEmergency: 1\n", [])).toBe(1);
	expect(emergencyFromCommit("fix: x\n\nemergency: level 2", [])).toBe(2);
	expect(emergencyFromCommit("fix: x", ["bug", "emergency-2"])).toBe(2);
	expect(emergencyFromCommit("fix: x\n\nEmergency: 2", ["Emergency-1"])).toBe(1);
	expect(emergencyFromCommit("fix: x\n\nThis is not an emergency: 1 thing", [""])).toBe(0);
	expect(emergencyFromCommit("fix: x\n\nEmergency: 3", ["emergency-3"])).toBe(0);
});

test("writes release notes that mark emergency releases", () => {
	const normal = releaseNotes("abc", "o/r", 0);
	expect(normal).toStartWith("Built from abc.");
	expect(normal).toContain("https://github.com/o/r/releases/latest/download/install.sh");
	expect(emergencyFromNotes(normal)).toBe(0);
	const urgent = releaseNotes("abc", "o/r", 1);
	expect(emergencyFromNotes(urgent)).toBe(1);
	expect(urgent).toContain("Built from abc.");
});

test("runs as a script the way the release workflow calls it", () => {
	const tags = join(dir, "tags.jsonl");
	writeFileSync(tags, '{"ref":"refs/tags/fold-server-v0.2.2","sha":"aaa"}\n{"ref":"refs/tags/fold-server-v0.2.4","sha":"bbb"}\n');
	const script = join(import.meta.dir, "release.ts");
	const run = (commit: string, tip: string, args = [script, tags], extra: Record<string, string> = {}) =>
		spawnSync(process.execPath, args, {
			encoding: "utf8",
			env: { ...process.env, COMMIT_MESSAGE: "", PR_LABELS: "", GITHUB_SHA: commit, MAIN_SHA: tip, ...extra },
		});
	const fresh = run("ccc", "ccc");
	expect(fresh.status).toBe(0);
	expect(fresh.stdout).toMatch(/^VERSION=\d+\.\d+\.\d+\nEXISTING_TAG=\nPUBLISH=true\nEMERGENCY=0\n$/);
	expect(fresh.stderr).toBe("");
	const notes = join(dir, "notes.md");
	const urgent = run("ccc", "ccc", [script, tags, notes], { PR_LABELS: "bug\nemergency-1", GITHUB_REPOSITORY: "o/r" });
	expect(urgent.stdout).toContain("EMERGENCY=1");
	expect(urgent.stderr).toContain("Emergency update, level 1");
	expect(emergencyFromNotes(readFileSync(notes, "utf8"))).toBe(1);
	expect(readFileSync(notes, "utf8")).toContain("github.com/o/r/");
	const rerun = run("bbb", "ccc");
	expect(rerun.stdout).toBe("VERSION=0.2.4\nEXISTING_TAG=fold-server-v0.2.4\nPUBLISH=false\nEMERGENCY=0\n");
	expect(rerun.stderr).toContain("already released");
	const stale = run("old", "ccc");
	expect(stale.stdout).toContain("PUBLISH=false");
	expect(stale.stderr).toContain("not the tip of main");
	expect(run("ccc", "").status).toBe(2);
	expect(run("ccc", "ccc", [script]).status).toBe(2);
});
