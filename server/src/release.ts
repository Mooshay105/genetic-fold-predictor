import { readFileSync, writeFileSync } from "node:fs";
import { Channel, EMERGENCY_NOTE, Emergency, NOTICE_END, emergencyNote, mostUrgent } from "./update";

/** Prefix of every fold-server release tag. */
export const TAG_PREFIX = "fold-server-v";

/** Branch that betas are released from. */
export const BETA_BRANCH = "main";

/** Branch that full releases are released from. */
export const STABLE_BRANCH = "prod";

/** A git tag and the commit it points at. Only lightweight tags (what `gh release create` makes) are matched to commits. */
export type TagRef = {
	/** Full ref name, such as `refs/tags/fold-server-v0.2.4`. */
	ref: string;
	/** Commit SHA the tag points at. */
	sha: string;
};

/** What the release workflow should do for a commit. */
export type ReleasePlan = {
	/** Version to build with, such as `0.2.14` or `0.2.14-beta.2`. */
	version: string;
	/** Channel the build is for. */
	channel: Channel;
	/** Tag that already releases this commit on the channel, so nothing should be published; null for a new release. */
	existingTag: string | null;
	/** Whether to publish: only a commit that is the tip of `main` or `prod` and has no release on the channel yet. */
	publish: boolean;
	/** Why nothing is published, for the workflow log; empty when publishing. */
	skipReason: string;
};

/** The parts of a pull request the release uses. */
export type PullRequest = {
	/** The description, used as the update notice. */
	body: string;
	/** Label names. */
	labels: string[];
	/** The commit the pull request's branch pointed at, when GitHub gives it. */
	headSha?: string;
};

/** A pull request as GitHub's API (or the `pull_request` event) gives it. */
type PullRequestJson = {
	body?: string | null;
	base?: { ref?: string };
	head?: { sha?: string };
	labels?: { name?: string }[];
};

/** Update notice used when the pull request has no description. */
export const NO_NOTICE = "No update notice was written for this release.";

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
 * Tells which channel a branch builds for: full releases from `prod`, and
 * betas from `main` and everything else (pull requests into `main` are dry
 * runs of the beta).
 * @param branch The branch pushed to, or the base branch of a pull request.
 * @returns The channel.
 */
export function channelForBranch(branch: string): Channel {
	return branch === STABLE_BRANCH ? "stable" : "beta";
}

function escape(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Picks the version of a build. The next full version is one more than the
 * highest released patch for the `major.minor` in `package.json`, starting at
 * 0, so versions never skip. A full release from `prod` gets that version,
 * such as `0.2.14`. A beta from `main` gets `<next full version>-beta.<k>`,
 * where `k` is one more than the last beta on the way to that version, such
 * as `0.2.14-beta.2`; after `0.2.14` ships, betas go on with `0.2.15-beta.1`.
 * Betas tagged in the older form `<version>-n<k>` count towards `k`, and a
 * commit released in that form is not released again.
 * A commit that already has a release on its channel keeps that version and is
 * not published again, and neither is a commit that is no longer the tip of
 * its branch (a re-run of an old commit would otherwise become the latest
 * release and downgrade users), nor a build of any other branch.
 * @param packageVersion The version in `server/package.json`, such as `0.2.0`.
 * @param tags Existing release tags.
 * @param commit The commit being built.
 * @param branch The branch it is built for.
 * @param branchTip The commit that branch points at now.
 * @returns The version, its channel, any existing release tag for the commit, and whether to publish.
 */
export function planRelease(packageVersion: string, tags: TagRef[], commit: string, branch: string, branchTip: string): ReleasePlan {
	const channel = channelForBranch(branch);
	const shape = channel === "stable" ? /^\d+\.\d+\.\d+$/ : /^\d+\.\d+\.\d+-(?:beta\.|n)\d+$/;
	const prefix = `refs/tags/${TAG_PREFIX}`;
	const versions = tags.filter((tag) => tag.ref.startsWith(prefix)).map((tag) => ({ sha: tag.sha, version: tag.ref.slice(prefix.length) }));
	const existing = versions.find((tag) => tag.sha === commit && shape.test(tag.version));
	if (existing) {
		const tag = `${TAG_PREFIX}${existing.version}`;
		return { version: existing.version, channel, existingTag: tag, publish: false, skipReason: `${commit} is already released as ${tag}` };
	}
	const highest = (pattern: RegExp, none: number) => {
		const found = versions.flatMap((tag) => {
			const match = tag.version.match(pattern);
			return match ? [Number(match[1])] : [];
		});
		return found.length === 0 ? none : Math.max(...found);
	};
	const [major = "0", minor = "0"] = packageVersion.split(".");
	const full = `${major}.${minor}.${highest(new RegExp(`^${escape(`${major}.${minor}.`)}(\\d+)$`), -1) + 1}`;
	const version = channel === "stable" ? full : `${full}-beta.${highest(new RegExp(`^${escape(full)}-(?:beta\\.|n)(\\d+)$`), 0) + 1}`;
	const skipReason =
		branch !== BETA_BRANCH && branch !== STABLE_BRANCH
			? `${branch} is not ${BETA_BRANCH} or ${STABLE_BRANCH}, so nothing is released from it`
			: commit !== branchTip
				? `${commit} is not the tip of ${branch} (${branchTip}), so publishing it would replace a newer release`
				: "";
	return { version, channel, existingTag: null, publish: skipReason === "", skipReason };
}

/**
 * Picks the pull request a commit came from, out of what
 * `gh api repos/<repo>/commits/<sha>/pulls` returns: the one merged into the
 * branch being released, or else the first.
 * @param text The JSON array, or an empty string when there is none.
 * @param branch The branch being released.
 * @returns The pull request's description, labels and head commit, or null when the commit has none.
 */
export function pullRequestFor(text: string, branch: string): PullRequest | null {
	const list: unknown = text.trim() ? JSON.parse(text) : [];
	const pulls = (Array.isArray(list) ? list : []).filter((pull): pull is PullRequestJson => typeof pull === "object" && pull !== null);
	const pull = pulls.find((candidate) => candidate.base?.ref === branch) ?? pulls[0];
	if (!pull) return null;
	const found: PullRequest = {
		body: typeof pull.body === "string" ? pull.body : "",
		labels: (pull.labels ?? []).map((label) => label.name ?? "").filter(Boolean),
	};
	if (typeof pull.head?.sha === "string" && pull.head.sha) found.headSha = pull.head.sha;
	return found;
}

/** Pull request labels that mark a merge as an emergency update, by level. */
export const EMERGENCY_LABELS: Record<string, Emergency> = { "emergency-1": 1, "emergency-2": 2 };

/**
 * Reads how urgent a release is from the commit it is built from: an
 * `Emergency: 1` or `Emergency: 2` line in the commit message (also
 * `Emergency: level 1`), or an `emergency-1` or `emergency-2` label on its
 * pull request. When several are given, the most urgent wins.
 * @param message The commit message.
 * @param labels Labels of the pull request the commit came from.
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
 * @returns `VERSION=...`, `CHANNEL=...`, `EXISTING_TAG=...`, `PUBLISH=...` and `EMERGENCY=...` lines.
 */
export function planToEnv(plan: ReleasePlan, emergency: Emergency = 0): string {
	return `VERSION=${plan.version}\nCHANNEL=${plan.channel}\nEXISTING_TAG=${plan.existingTag ?? ""}\nPUBLISH=${plan.publish}\nEMERGENCY=${emergency}\n`;
}

/**
 * Turns a pull request description into an update notice: line endings made
 * plain, and any line that looks like the emergency marker or the notice end
 * dropped, so a description cannot fake either.
 * @param body The pull request description.
 * @returns The notice, or `NO_NOTICE` when the description is empty.
 */
export function noticeFromBody(body: string): string {
	const lines = body
		.replace(/\r\n?/g, "\n")
		.split("\n")
		.filter((line) => !EMERGENCY_NOTE.test(line.trim()) && !line.includes(NOTICE_END));
	return lines.join("\n").trim() || NO_NOTICE;
}

/**
 * Writes the notes of a release: the emergency line for an emergency release,
 * then the update notice (which the status page shows), then `NOTICE_END`
 * and how to install the release.
 * @param commit The commit it is built from.
 * @param repo The `owner/name` repository.
 * @param emergency The emergency level.
 * @param notice The update notice, from `noticeFromBody`.
 * @param channel The channel the release is for.
 * @returns The notes.
 */
export function releaseNotes(commit: string, repo: string, emergency: Emergency, notice: string = NO_NOTICE, channel: Channel = "stable"): string {
	const install =
		channel === "stable"
			? [
					"Install or update:",
					"",
					"```sh",
					`curl -fsSL https://github.com/${repo}/releases/latest/download/install.sh | sh`,
					"```",
					"",
					"Or press Update on the status page (http://localhost:8766).",
				]
			: [
					"This is a beta built from `main`. Servers on the beta channel offer it in Settings > Fold servers; to join the channel, run:",
					"",
					"```sh",
					"fold-server update --channel beta",
					"```",
					"",
					"A fold-server older than the first beta does not know that name yet; use `--channel nightly` there.",
				];
	const parts = [emergencyNote(emergency), notice, NOTICE_END, `Built from ${commit}.`, install.join("\n")].filter(Boolean);
	return `${parts.join("\n\n")}\n`;
}

if ((import.meta as { main?: boolean }).main) {
	const [tagsFile, notesFile, pullsFile] = process.argv.slice(2);
	const commit = process.env.GITHUB_SHA;
	const branch = process.env.BRANCH;
	const branchTip = process.env.BRANCH_SHA ?? "";
	if (!tagsFile || !commit || !branch) {
		console.error(
			"usage: GITHUB_SHA=<sha> BRANCH=<branch> BRANCH_SHA=<sha> [COMMIT_MESSAGE=...] [GITHUB_REPOSITORY=...] bun server/src/release.ts <tags.jsonl> [notes.md] [pulls.json]",
		);
		process.exit(2);
	}
	const packageJson = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };
	const plan = planRelease(packageJson.version, parseTagLines(readFileSync(tagsFile, "utf8")), commit, branch, branchTip);
	const pull = pullsFile ? pullRequestFor(readFileSync(pullsFile, "utf8"), branch) : null;
	const emergency = emergencyFromCommit(process.env.COMMIT_MESSAGE ?? "", pull?.labels ?? []);
	if (plan.skipReason) console.error(`Not publishing: ${plan.skipReason}.`);
	if (emergency) console.error(`Emergency update, level ${emergency}.`);
	if (notesFile && !pull) console.error("No pull request was found for this commit, so the release has no update notice.");
	if (notesFile) writeFileSync(notesFile, releaseNotes(commit, process.env.GITHUB_REPOSITORY ?? "", emergency, noticeFromBody(pull?.body ?? ""), plan.channel));
	process.stdout.write(planToEnv(plan, emergency));
}
