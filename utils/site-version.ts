/** GitHub API list of recent releases, newest first; every push to `main` gets a release tagged with its commit. */
export const SITE_RELEASES_API = "https://api.github.com/repos/Mooshay105/genetic-fold-predictor/releases?per_page=100";

/** Prefix of every release tag; the rest of the tag is the version. */
const TAG_PREFIX = "fold-server-v";

/** What `/api/version` answers. */
export type SiteVersion = {
	/** Commit the answering deployment was built from; empty outside Vercel. */
	latestCommit: string;
	/** Commit that was asked about; empty when none was. */
	commit: string;
	/** fold-server version released from `commit`, such as `0.3.5-n2`; null when no release matches it. */
	version: string | null;
};

/** The parts of a GitHub release this file reads. */
type ReleaseJson = {
	tag_name?: unknown;
	target_commitish?: unknown;
	draft?: unknown;
};

/** The fetch signature used here, so tests can pass a stub. */
export type VersionFetch = (url: string, init?: RequestInit & { next?: { revalidate?: number } }) => Promise<Response>;

/**
 * Checks that a value looks like a git commit SHA (7 to 40 hex characters).
 * @param value Candidate value.
 * @returns True for a commit SHA.
 */
export function isCommitSha(value: unknown): value is string {
	return typeof value === "string" && /^[0-9a-f]{7,40}$/i.test(value);
}

/**
 * Finds the version released from a commit. A full release wins over a nightly one.
 * @param releases The GitHub release list.
 * @param commit Full commit SHA.
 * @returns The version, such as `0.3.5` or `0.3.5-n2`, or null when no release was built from that commit.
 */
export function versionForCommit(releases: unknown, commit: string): string | null {
	if (!Array.isArray(releases) || !isCommitSha(commit)) return null;
	const versions = (releases as ReleaseJson[])
		.filter(
			(release) =>
				release &&
				release.draft !== true &&
				typeof release.target_commitish === "string" &&
				release.target_commitish.toLowerCase() === commit.toLowerCase() &&
				typeof release.tag_name === "string" &&
				release.tag_name.startsWith(TAG_PREFIX),
		)
		.map((release) => (release.tag_name as string).slice(TAG_PREFIX.length));
	return versions.find((version) => !version.includes("-")) ?? versions[0] ?? null;
}

/**
 * Looks up the version released from a commit on GitHub.
 * @param commit Full commit SHA.
 * @param fetcher The fetch function.
 * @returns The version, or null when the commit has no release or GitHub cannot be reached.
 */
export async function fetchVersionForCommit(commit: string, fetcher: VersionFetch = fetch): Promise<string | null> {
	if (!isCommitSha(commit)) return null;
	try {
		const response = await fetcher(SITE_RELEASES_API, {
			headers: { Accept: "application/vnd.github+json", "User-Agent": "genetic-fold-predictor" },
			next: { revalidate: 300 },
		});
		if (!response.ok) return null;
		return versionForCommit(await response.json(), commit);
	} catch {
		return null;
	}
}

/**
 * Text shown for the site's version.
 * @param version The released version, or null.
 * @param commit The commit the site was built from; empty in development.
 * @returns Such as `0.3.5-n2`, `build 1a2b3c4` or `development build`.
 */
export function versionLabel(version: string | null, commit: string): string {
	if (version) return version;
	if (isCommitSha(commit)) return `build ${commit.slice(0, 7)}`;
	return "development build";
}

/**
 * Whether a newer deployment than the one the page was loaded from is live.
 * @param pageCommit Commit the open page was built from.
 * @param latestCommit Commit the newest deployment was built from.
 * @returns True when both are known and they differ.
 */
export function hasNewerDeploy(pageCommit: string, latestCommit: string): boolean {
	return isCommitSha(pageCommit) && isCommitSha(latestCommit) && pageCommit.toLowerCase() !== latestCommit.toLowerCase();
}

/**
 * Reads a `/api/version` answer.
 * @param value Parsed JSON.
 * @returns The answer, or null when it is malformed.
 */
export function parseSiteVersion(value: unknown): SiteVersion | null {
	if (!value || typeof value !== "object") return null;
	const v = value as Record<string, unknown>;
	if (typeof v.latestCommit !== "string" || typeof v.commit !== "string") return null;
	if (v.version !== null && typeof v.version !== "string") return null;
	return { latestCommit: v.latestCommit, commit: v.commit, version: v.version };
}
