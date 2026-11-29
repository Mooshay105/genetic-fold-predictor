import { readFileSync, writeFileSync } from "node:fs";
import { Emergency, emergencyNote, mostUrgent } from "./update";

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
	/** Whether to publish: only a commit that is the tip of `main` and has no release yet. */
	publish: boolean;
	/** Why nothing is published, for the workflow log; empty when publishing. */
	skipReason: string;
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
 * that already has a release keeps that version and is not published again,
 * and neither is any commit that is no longer the tip of `main` (a re-run of
 * an old commit would otherwise become the latest release and downgrade users).
 * @param packageVersion The version in `server/package.json`, such as `0.2.0`.
 * @param tags Existing release tags.
 * @param commit The commit being built.
 * @param mainTip The commit `main` points at now.
 * @returns The version, any existing release tag for the commit, and whether to publish.
 */
export function planRelease(packageVersion: string, tags: TagRef[], commit: string, mainTip: string): ReleasePlan {
	const existing = tags.find((tag) => tag.sha === commit && tag.ref.startsWith(`refs/tags/${TAG_PREFIX}`));
	if (existing) {
		const tag = existing.ref.slice("refs/tags/".length);
		return { version: tag.slice(TAG_PREFIX.length), existingTag: tag, publish: false, skipReason: `${commit} is already released as ${tag}` };
	}
	const [major = "0", minor = "0"] = packageVersion.split(".");
	const prefix = `refs/tags/${TAG_PREFIX}${major}.${minor}.`;
	const patches = tags
		.map((tag) => tag.ref)
		.filter((ref) => ref.startsWith(prefix) && /^\d+$/.test(ref.slice(prefix.length)))
		.map((ref) => Number(ref.slice(prefix.length)));
	const next = patches.length === 0 ? 1 : Math.max(...patches) + 1;
	const isTip = commit === mainTip;
	return {
		version: `${major}.${minor}.${next}`,
		existingTag: null,
		publish: isTip,
		skipReason: isTip ? "" : `${commit} is not the tip of main (${mainTip}), so publishing it would replace a newer release`,
	};
}

/** Pull request labels that mark a merge as an emergency update, by level. */
export const EMERGENCY_LABELS: Record<string, Emergency> = { "emergency-1": 1, "emergency-2": 2 };

/**
 * Reads how urgent a release is from the commit it is built from: an
 * `Emergency: 1` or `Emergency: 2` line in the commit message (also
 * `Emergency: level 1`), or an `emergency-1` or `emergency-2` label on its
 * pull request. When several are given, the most urgent wins.
 * @param message The commit message.
 * @param labels Labels of the pull requests the commit came from.
 * @returns The emergency level, 0 for a normal release.
 */
export function emergencyFromCommit(message: string, labels: string[]): Emergency {
	const levels: Emergency[] = [...message.matchAll(/^emergency:\s*(?:level\s*)?([12])\s*$/gim)].map((match) => Number(match[1]) as Emergency);
	for (const label of labels) levels.push(EMERGENCY_LABELS[label.trim().toLowerCase()] ?? 0);
	return mostUrgent(levels);
}

/**
 * Formats a plan as lines for `$GITHUB_ENV`.
 * @param plan The plan.
 * @param emergency The emergency level of the release.
 * @returns `VERSION=...`, `EXISTING_TAG=...`, `PUBLISH=...` and `EMERGENCY=...` lines.
 */
export function planToEnv(plan: ReleasePlan, emergency: Emergency = 0): string {
	return `VERSION=${plan.version}\nEXISTING_TAG=${plan.existingTag ?? ""}\nPUBLISH=${plan.publish}\nEMERGENCY=${emergency}\n`;
}

/**
 * Writes the notes of a release.
 * @param commit The commit it is built from.
 * @param repo The `owner/name` repository.
 * @param emergency The emergency level.
 * @returns The notes, starting with the emergency line for an emergency release.
 */
export function releaseNotes(commit: string, repo: string, emergency: Emergency): string {
	const body = [
		`Built from ${commit}.`,
		"",
		"Install or update:",
		"",
		"```sh",
		`curl -fsSL https://github.com/${repo}/releases/latest/download/install.sh | sh`,
		"```",
		"",
		"Or press Update on the status page (http://localhost:8766).",
	].join("\n");
	const note = emergencyNote(emergency);
	return note ? `${note}\n\n${body}\n` : `${body}\n`;
}

if ((import.meta as { main?: boolean }).main) {
	const [tagsFile, notesFile] = process.argv.slice(2);
	const commit = process.env.GITHUB_SHA;
	const mainTip = process.env.MAIN_SHA;
	if (!tagsFile || !commit || !mainTip) {
		console.error("usage: GITHUB_SHA=<sha> MAIN_SHA=<sha> [COMMIT_MESSAGE=...] [PR_LABELS=...] [GITHUB_REPOSITORY=...] bun server/src/release.ts <tags.jsonl> [notes.md]");
		process.exit(2);
	}
	const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
	const plan = planRelease(packageJson.version, parseTagLines(readFileSync(tagsFile, "utf8")), commit, mainTip);
	const emergency = emergencyFromCommit(process.env.COMMIT_MESSAGE ?? "", (process.env.PR_LABELS ?? "").split("\n"));
	if (plan.skipReason) console.error(`Not publishing: ${plan.skipReason}.`);
	if (emergency) console.error(`Emergency update, level ${emergency}.`);
	if (notesFile) writeFileSync(notesFile, releaseNotes(commit, process.env.GITHUB_REPOSITORY ?? "", emergency));
	process.stdout.write(planToEnv(plan, emergency));
}
