import { readFileSync } from "node:fs";

/** Prefix of every fold-server release tag. */
export const TAG_PREFIX = "fold-server-v";

/** A git tag and the commit it points at. Only lightweight tags (what `gh release create` makes) are matched to commits. */
export type TagRef = {
	/** Full ref name, such as `refs/tags/fold-server-v0.2.4`. */
	ref: string;
	/** Commit SHA the tag points at. */
	sha: string;
};

/** What the release workflow should do for a commit. */
export type ReleasePlan = {
	/** Version to build with. */
	version: string;
	/** Tag that already releases this commit, so nothing should be published; null for a new release. */
	existingTag: string | null;
};

/**
 * Reads the output of `gh api .../matching-refs/tags/... --jq '.[] | {ref, sha: .object.sha}'`,
 * one JSON object per line.
 * @param text The command output.
 * @returns The tags.
 */
export function parseTagLines(text: string): TagRef[] {
	return text
		.split("\n")
		.map((line) => line.trim())
		.filter(Boolean)
		.map((line) => {
			const { ref, sha } = JSON.parse(line) as Partial<TagRef>;
			if (typeof ref !== "string" || typeof sha !== "string") throw new Error(`Not a tag line: ${line}`);
			return { ref, sha };
		});
}

/**
 * Picks the next release version: one more than the highest released patch
 * for the `major.minor` in `package.json`, starting at 1, so versions never
 * skip however many pull request or failed runs happen in between. A commit
 * that already has a release keeps that version and is not published again.
 * @param packageVersion The version in `server/package.json`, such as `0.2.0`.
 * @param tags Existing release tags.
 * @param commit The commit being built.
 * @returns The version and any existing release tag for the commit.
 */
export function planRelease(packageVersion: string, tags: TagRef[], commit: string): ReleasePlan {
	const existing = tags.find((tag) => tag.sha === commit && tag.ref.startsWith(`refs/tags/${TAG_PREFIX}`));
	if (existing) {
		const tag = existing.ref.slice("refs/tags/".length);
		return { version: tag.slice(TAG_PREFIX.length), existingTag: tag };
	}
	const [major = "0", minor = "0"] = packageVersion.split(".");
	const prefix = `refs/tags/${TAG_PREFIX}${major}.${minor}.`;
	const patches = tags
		.map((tag) => tag.ref)
		.filter((ref) => ref.startsWith(prefix) && /^\d+$/.test(ref.slice(prefix.length)))
		.map((ref) => Number(ref.slice(prefix.length)));
	const next = patches.length === 0 ? 1 : Math.max(...patches) + 1;
	return { version: `${major}.${minor}.${next}`, existingTag: null };
}

/**
 * Formats a plan as lines for `$GITHUB_ENV`.
 * @param plan The plan.
 * @returns `VERSION=...` and `EXISTING_TAG=...` lines.
 */
export function planToEnv(plan: ReleasePlan): string {
	return `VERSION=${plan.version}\nEXISTING_TAG=${plan.existingTag ?? ""}\n`;
}

if ((import.meta as { main?: boolean }).main) {
	const [tagsFile] = process.argv.slice(2);
	const commit = process.env.GITHUB_SHA;
	if (!tagsFile || !commit) {
		console.error("usage: GITHUB_SHA=<sha> bun server/src/release.ts <tags.jsonl>");
		process.exit(2);
	}
	const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
	const plan = planRelease(packageJson.version, parseTagLines(readFileSync(tagsFile, "utf8")), commit);
	process.stdout.write(planToEnv(plan));
}
