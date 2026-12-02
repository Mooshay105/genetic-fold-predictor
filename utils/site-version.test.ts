import { expect, test } from "bun:test";
import {
	SITE_RELEASES_API,
	fetchVersionForCommit,
	hasNewerDeploy,
	isCommitSha,
	parseSiteVersion,
	versionForCommit,
	versionLabel,
} from "./site-version";

const sha = "a".repeat(40);
const other = "b".repeat(40);

test("isCommitSha accepts short and full hex SHAs only", () => {
	expect(isCommitSha(sha)).toBe(true);
	expect(isCommitSha("1a2b3c4")).toBe(true);
	expect(isCommitSha("1a2b3c")).toBe(false);
	expect(isCommitSha("main")).toBe(false);
	expect(isCommitSha(undefined)).toBe(false);
});

test("versionForCommit finds the release built from a commit and prefers a full release", () => {
	const releases = [
		{ tag_name: "fold-server-v0.3.5-n1", target_commitish: other },
		{ tag_name: "fold-server-v0.3.4-n3", target_commitish: sha },
		{ tag_name: "fold-server-v0.3.4", target_commitish: sha.toUpperCase() },
	];
	expect(versionForCommit(releases, sha)).toBe("0.3.4");
	expect(versionForCommit(releases.slice(0, 2), sha)).toBe("0.3.4-n3");
	expect(versionForCommit(releases, "c".repeat(40))).toBeNull();
});

test("versionForCommit skips drafts, other tags and malformed input", () => {
	expect(versionForCommit([{ tag_name: "fold-server-v1.0.0", target_commitish: sha, draft: true }], sha)).toBeNull();
	expect(versionForCommit([{ tag_name: "v1.0.0", target_commitish: sha }], sha)).toBeNull();
	expect(versionForCommit([null, { tag_name: 3, target_commitish: sha }], sha)).toBeNull();
	expect(versionForCommit({}, sha)).toBeNull();
	expect(versionForCommit([], "main")).toBeNull();
});

test("fetchVersionForCommit reads GitHub's release list", async () => {
	const urls: string[] = [];
	const version = await fetchVersionForCommit(sha, async (url) => {
		urls.push(url);
		return new Response(JSON.stringify([{ tag_name: "fold-server-v0.3.5-n2", target_commitish: sha }]));
	});
	expect(version).toBe("0.3.5-n2");
	expect(urls).toEqual([SITE_RELEASES_API]);
});

test("fetchVersionForCommit returns null on errors and bad SHAs without failing", async () => {
	expect(await fetchVersionForCommit(sha, async () => new Response("", { status: 403 }))).toBeNull();
	expect(
		await fetchVersionForCommit(sha, async () => {
			throw new Error("offline");
		}),
	).toBeNull();
	let called = false;
	expect(
		await fetchVersionForCommit("", async () => {
			called = true;
			return new Response("[]");
		}),
	).toBeNull();
	expect(called).toBe(false);
});

test("versionLabel falls back to the short commit, then to a development label", () => {
	expect(versionLabel("0.3.5", sha)).toBe("0.3.5");
	expect(versionLabel(null, "1234567890abcdef")).toBe("build 1234567");
	expect(versionLabel(null, "")).toBe("development build");
});

test("hasNewerDeploy needs two known, different commits", () => {
	expect(hasNewerDeploy(sha, other)).toBe(true);
	expect(hasNewerDeploy(sha, sha.toUpperCase())).toBe(false);
	expect(hasNewerDeploy("", other)).toBe(false);
	expect(hasNewerDeploy(sha, "")).toBe(false);
});

test("parseSiteVersion accepts the route's answer and rejects anything else", () => {
	expect(parseSiteVersion({ latestCommit: sha, commit: sha, version: "0.3.5" })).toEqual({
		latestCommit: sha,
		commit: sha,
		version: "0.3.5",
	});
	expect(parseSiteVersion({ latestCommit: "", commit: "", version: null })).toEqual({ latestCommit: "", commit: "", version: null });
	expect(parseSiteVersion(null)).toBeNull();
	expect(parseSiteVersion({ latestCommit: 1, commit: "", version: null })).toBeNull();
	expect(parseSiteVersion({ latestCommit: "", commit: "", version: 2 })).toBeNull();
});
