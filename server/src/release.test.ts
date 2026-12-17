import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	NO_NOTICE,
	TagRef,
	channelForBranch,
	emergencyFromCommit,
	noticeFromBody,
	parseTagLines,
	planRelease,
	planToEnv,
	pullRequestFor,
	releaseNotes,
} from "./release";
import { NOTICE_END, emergencyFromNotes, emergencyNote, updateNotice } from "./update";

const tag = (version: string, sha: string): TagRef => ({ ref: `refs/tags/fold-server-v${version}`, sha });

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-release-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

test("builds full releases from prod and betas from everything else", () => {
	expect(channelForBranch("prod")).toBe("stable");
	expect(channelForBranch("main")).toBe("beta");
	expect(channelForBranch("feat/x")).toBe("beta");
});

test("continues full releases from the highest one, ignoring gaps", () => {
	const tags = [tag("0.2.2", "aaa"), tag("0.2.4", "bbb"), tag("0.2.5-n3", "ccc")];
	expect(planRelease("0.2.0", tags, "ddd", "prod", "ddd")).toEqual({
		version: "0.2.5",
		channel: "stable",
		existingTag: null,
		publish: true,
		skipReason: "",
	});
});

test("numbers betas after the next full version, starting again after each full release", () => {
	const tags = [tag("0.2.13", "a"), tag("0.2.14-beta.1", "b"), tag("0.2.14-beta.2", "c"), tag("0.2.13-beta.9", "d")];
	expect(planRelease("0.2.0", tags, "e", "main", "e")).toMatchObject({ version: "0.2.14-beta.3", channel: "beta", publish: true });
	expect(planRelease("0.2.0", [...tags, tag("0.2.14", "f")], "g", "main", "g").version).toBe("0.2.15-beta.1");
	expect(planRelease("0.2.0", [tag("0.2.13", "a")], "b", "main", "b").version).toBe("0.2.14-beta.1");
	expect(planRelease("0.2.0", [tag("0.2.13", "z"), tag("0.2.14-beta.10", "a"), tag("0.2.14-beta.9", "b")], "c", "main", "c").version).toBe("0.2.14-beta.11");
});

test("continues the count from betas tagged in the older -nK form", () => {
	expect(planRelease("1.0.0", [tag("1.0.0", "a"), tag("1.0.1-n1", "b"), tag("1.0.1-n5", "c")], "d", "main", "d").version).toBe("1.0.1-beta.6");
	expect(planRelease("1.0.0", [tag("1.0.0", "a"), tag("1.0.1-n5", "c"), tag("1.0.1-beta.6", "d")], "e", "main", "e").version).toBe("1.0.1-beta.7");
	expect(planRelease("1.0.0", [tag("1.0.1-n5", "c")], "c", "main", "c")).toMatchObject({ version: "1.0.1-n5", existingTag: "fold-server-v1.0.1-n5", publish: false });
	expect(planRelease("1.0.0", [tag("1.0.0", "a"), tag("1.0.1-n5", "c")], "f", "prod", "f").version).toBe("1.0.1");
});

test("compares patches as numbers, not text", () => {
	const tags = [tag("0.2.9", "a"), tag("0.2.10", "b"), tag("0.2.2", "c")];
	expect(planRelease("0.2.0", tags, "d", "prod", "d").version).toBe("0.2.11");
});

test("starts a new major or minor at patch 0", () => {
	expect(planRelease("1.0.0", [tag("0.3.4", "a"), tag("0.3.5-n5", "b")], "c", "prod", "c").version).toBe("1.0.0");
	expect(planRelease("1.0.0", [tag("0.3.4", "a"), tag("0.3.5-n5", "b")], "c", "main", "c").version).toBe("1.0.0-beta.1");
	expect(planRelease("1.0.0", [tag("1.0.0-beta.1", "a"), tag("1.0.0-beta.2", "b")], "c", "main", "c").version).toBe("1.0.0-beta.3");
	expect(planRelease("1.0.0", [tag("1.0.0-beta.2", "b")], "c", "prod", "c").version).toBe("1.0.0");
	expect(planRelease("1.0.0", [tag("1.0.0", "a")], "b", "main", "b").version).toBe("1.0.1-beta.1");
	expect(planRelease("1.0.0", [tag("1.0.0", "a")], "b", "prod", "b").version).toBe("1.0.1");
	expect(planRelease("0.2.0", [], "a", "prod", "a").version).toBe("0.2.0");
});

test("moves from the 1.0 betas to 2.0.0", () => {
	const tags = [tag("1.0.0", "a"), tag("1.0.1-n3", "b"), tag("1.0.1-beta.5", "c")];
	expect(planRelease("2.0.0", tags, "d", "main", "d").version).toBe("2.0.0-beta.1");
	expect(planRelease("2.0.0", [...tags, tag("2.0.0-beta.1", "d")], "e", "prod", "e").version).toBe("2.0.0");
	expect(planRelease("2.0.0", [...tags, tag("2.0.0", "e")], "f", "main", "f").version).toBe("2.0.1-beta.1");
});

test("keeps the version of a commit that is already released on its channel, so re-runs publish nothing", () => {
	const tags = [tag("0.2.4", "bbb"), tag("0.2.5", "ccc"), tag("0.2.6-beta.1", "ddd")];
	expect(planRelease("0.2.0", tags, "bbb", "prod", "ccc")).toMatchObject({ version: "0.2.4", existingTag: "fold-server-v0.2.4", publish: false });
	expect(planRelease("0.2.0", tags, "ddd", "main", "ddd")).toMatchObject({ version: "0.2.6-beta.1", existingTag: "fold-server-v0.2.6-beta.1", publish: false });
});

test("a commit with a beta can still get a full release, and the other way round", () => {
	const tags = [tag("0.2.13", "a"), tag("0.2.14-beta.1", "b")];
	expect(planRelease("0.2.0", tags, "b", "prod", "b")).toMatchObject({ version: "0.2.14", existingTag: null, publish: true });
	expect(planRelease("0.2.0", tags, "a", "main", "a")).toMatchObject({ version: "0.2.14-beta.2", existingTag: null, publish: true });
});

test("never publishes a commit that is no longer the tip of its branch", () => {
	const tags = [tag("0.2.5", "new")];
	const plan = planRelease("0.2.0", tags, "old", "main", "new");
	expect(plan.publish).toBe(false);
	expect(plan.existingTag).toBeNull();
	expect(plan.skipReason).toContain("not the tip of main");
	expect(planRelease("0.2.0", tags, "old", "prod", "new").skipReason).toContain("not the tip of prod");
	expect(planRelease("0.2.0", tags, "newer", "main", "newer").publish).toBe(true);
});

test("never publishes from a branch other than main or prod", () => {
	const plan = planRelease("0.2.0", [], "a", "feat/x", "a");
	expect(plan).toMatchObject({ version: "0.2.0-beta.1", publish: false });
	expect(plan.skipReason).toContain("feat/x is not main or prod");
});

test("ignores tags that are not fold-server releases", () => {
	const tags = [
		tag("0.2.3", "a"),
		tag("0.2.99-rc1", "b"),
		{ ref: "refs/tags/v0.2.50", sha: "c" },
		{ ref: "refs/tags/other-0.2.40", sha: "d" },
		tag("0.20.7", "f"),
	];
	expect(planRelease("0.2.0", tags, "e", "prod", "e").version).toBe("0.2.4");
	expect(planRelease("0.2.0", tags, "c", "prod", "c").existingTag).toBeNull();
	expect(planRelease("0.2.0", tags, "b", "prod", "b").existingTag).toBeNull();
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
	expect(planToEnv({ version: "0.2.5", channel: "stable", existingTag: null, publish: true, skipReason: "" })).toBe(
		"VERSION=0.2.5\nCHANNEL=stable\nEXISTING_TAG=\nPUBLISH=true\nEMERGENCY=0\n",
	);
	expect(planToEnv({ version: "0.2.4-beta.1", channel: "beta", existingTag: "fold-server-v0.2.4-beta.1", publish: false, skipReason: "x" }, 1)).toBe(
		"VERSION=0.2.4-beta.1\nCHANNEL=beta\nEXISTING_TAG=fold-server-v0.2.4-beta.1\nPUBLISH=false\nEMERGENCY=1\n",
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

test("picks the pull request merged into the branch being released", () => {
	const pulls = JSON.stringify([
		{ body: "into main", base: { ref: "main" }, labels: [{ name: "bug" }] },
		{ body: "into prod", base: { ref: "prod" }, labels: [{ name: "emergency-2" }, {}] },
	]);
	expect(pullRequestFor(pulls, "prod")).toEqual({ body: "into prod", labels: ["emergency-2"] });
	expect(pullRequestFor(pulls, "main")).toEqual({ body: "into main", labels: ["bug"] });
	expect(pullRequestFor(pulls, "other")).toEqual({ body: "into main", labels: ["bug"] });
	expect(pullRequestFor('[{"body":null}]', "main")).toEqual({ body: "", labels: [] });
	expect(pullRequestFor("[]", "main")).toBeNull();
	expect(pullRequestFor("", "main")).toBeNull();
	expect(pullRequestFor("[null, 3]", "main")).toBeNull();
	expect(pullRequestFor("{}", "main")).toBeNull();
});

test("turns a pull request description into an update notice that cannot fake markers", () => {
	expect(noticeFromBody("## Summary\r\n\r\nFaster folds.\r\n")).toBe("## Summary\n\nFaster folds.");
	expect(noticeFromBody("  \n")).toBe(NO_NOTICE);
	expect(noticeFromBody(`${emergencyNote(1)}\nReal text\n${NOTICE_END}\nmore`)).toBe("Real text\nmore");
});

test("writes release notes with the update notice the Settings page reads back", () => {
	const normal = releaseNotes("abc", "o/r", 0, "Faster folds.\n\n- Less RAM");
	expect(normal).toStartWith("Faster folds.");
	expect(normal).toContain("Built from abc.");
	expect(normal).toContain("https://github.com/o/r/releases/latest/download/install.sh");
	expect(emergencyFromNotes(normal)).toBe(0);
	expect(updateNotice(normal)).toBe("Faster folds.\n\n- Less RAM");
	const urgent = releaseNotes("abc", "o/r", 1, "Closes a hole.");
	expect(emergencyFromNotes(urgent)).toBe(1);
	expect(updateNotice(urgent)).toBe("Closes a hole.");
	const beta = releaseNotes("abc", "o/r", 0, "Try this.", "beta");
	expect(beta).toContain("fold-server update --channel beta");
	expect(beta).toContain("--channel nightly");
	expect(beta).not.toContain("releases/latest");
	expect(updateNotice(releaseNotes("abc", "o/r", 0))).toBe(NO_NOTICE);
});

test("runs as a script the way the release workflow calls it", () => {
	const tags = join(dir, "tags.jsonl");
	writeFileSync(
		tags,
		'{"ref":"refs/tags/fold-server-v0.2.2","sha":"aaa"}\n{"ref":"refs/tags/fold-server-v0.2.4","sha":"bbb"}\n{"ref":"refs/tags/fold-server-v0.2.5-n1","sha":"nnn"}\n',
	);
	const pulls = join(dir, "pulls.json");
	writeFileSync(pulls, JSON.stringify([{ body: "Faster folds.", base: { ref: "main" }, labels: [{ name: "emergency-1" }] }]));
	const script = join(import.meta.dir, "release.ts");
	const run = (commit: string, branch: string, tip: string, args = [script, tags], extra: Record<string, string> = {}) =>
		spawnSync(process.execPath, args, {
			encoding: "utf8",
			env: { ...process.env, COMMIT_MESSAGE: "", GITHUB_SHA: commit, BRANCH: branch, BRANCH_SHA: tip, ...extra },
		});
	const fresh = run("ccc", "main", "ccc");
	expect(fresh.status).toBe(0);
	expect(fresh.stdout).toMatch(/^VERSION=\d+\.\d+\.\d+-beta\.\d+\nCHANNEL=beta\nEXISTING_TAG=\nPUBLISH=true\nEMERGENCY=0\n$/);
	expect(fresh.stderr).toBe("");
	const full = run("ccc", "prod", "ccc");
	expect(full.stdout).toMatch(/^VERSION=\d+\.\d+\.\d+\nCHANNEL=stable\n/);
	const notes = join(dir, "notes.md");
	const urgent = run("ccc", "main", "ccc", [script, tags, notes, pulls], { GITHUB_REPOSITORY: "o/r" });
	expect(urgent.stdout).toContain("EMERGENCY=1");
	expect(urgent.stderr).toContain("Emergency update, level 1");
	expect(emergencyFromNotes(readFileSync(notes, "utf8"))).toBe(1);
	expect(updateNotice(readFileSync(notes, "utf8"))).toBe("Faster folds.");
	const bare = run("ccc", "prod", "ccc", [script, tags, notes], { GITHUB_REPOSITORY: "o/r" });
	expect(bare.stderr).toContain("No pull request was found");
	expect(readFileSync(notes, "utf8")).toContain("github.com/o/r/");
	const rerun = run("bbb", "prod", "ccc");
	expect(rerun.stdout).toBe("VERSION=0.2.4\nCHANNEL=stable\nEXISTING_TAG=fold-server-v0.2.4\nPUBLISH=false\nEMERGENCY=0\n");
	expect(rerun.stderr).toContain("already released");
	const stale = run("old", "main", "ccc");
	expect(stale.stdout).toContain("PUBLISH=false");
	expect(stale.stderr).toContain("not the tip of main");
	expect(run("ccc", "", "ccc").status).toBe(2);
	expect(run("ccc", "main", "ccc", [script]).status).toBe(2);
});
