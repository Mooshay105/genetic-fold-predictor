import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { NO_NOTICE, TAG_PREFIX, TagRef, noticeFromBody, parseTagLines, pullRequestFor, releaseNotes } from "./release";
import { CHANNELS, Channel, Emergency } from "./update";

/** AI providers that can write the patch notes. */
export type PatchNotesProvider = "openai" | "anthropic";

/** Every provider, for validating `PATCH_NOTES_PROVIDER`. */
export const PATCH_NOTES_PROVIDERS: PatchNotesProvider[] = ["openai", "anthropic"];

/** Model each provider uses when `PATCH_NOTES_MODEL` is not set. */
export const DEFAULT_PATCH_NOTES_MODELS: Record<PatchNotesProvider, string> = {
	openai: "gpt-6.2-sol",
	anthropic: "claude-sonnet-5-5",
};

/** Environment variable that holds each provider's API key. */
export const PATCH_NOTES_KEY_VARIABLES: Record<PatchNotesProvider, string> = {
	openai: "OPENAI_API_KEY",
	anthropic: "ANTHROPIC_API_KEY",
};

/** Most commits put in the prompt; older ones in the range are left out. */
export const MAX_COMMITS = 200;

/** Most characters of commit messages put in the prompt. */
export const MAX_COMMIT_CHARS = 60_000;

/** Most characters of patch notes kept; longer answers are rejected. */
export const MAX_NOTES_CHARS = 8_000;

/** How long to wait for the provider, in milliseconds. */
export const PATCH_NOTES_TIMEOUT_MS = 180_000;

/** Which provider and model to ask, and the key to ask with. */
export type PatchNotesConfig = {
	/** The provider. */
	provider: PatchNotesProvider;
	/** The provider's model id. */
	model: string;
	/** The provider's API key. */
	apiKey: string;
};

/** What the patch notes are written from. */
export type PatchNotesInput = {
	/** Version being released, such as `1.0.3` or `1.0.3-beta.2`. */
	version: string;
	/** Channel it is released on. */
	channel: Channel;
	/** Description of the pull request the release came from, or an empty string. */
	pullBody: string;
	/** Messages of the commits since the last release on the channel, newest first. */
	commits: string;
};

/** The provider's answer: notes, or why there are none. */
export type PatchNotesResult = { ok: true; notes: string } | { ok: false; reason: string };

/** Separator `git log` puts after each commit message in `commitLogArgs`. */
export const COMMIT_SEPARATOR = "---8<--- end of commit ---8<---";

type ParsedVersion = { sha: string; parts: [number, number, number]; beta: number | null };

function parseVersion(tag: TagRef): ParsedVersion | null {
	const prefix = `refs/tags/${TAG_PREFIX}`;
	if (!tag.ref.startsWith(prefix)) return null;
	const match = tag.ref.slice(prefix.length).match(/^(\d+)\.(\d+)\.(\d+)(?:-(?:beta\.|n)(\d+))?$/);
	if (!match) return null;
	return { sha: tag.sha, parts: [Number(match[1]), Number(match[2]), Number(match[3])], beta: match[4] === undefined ? null : Number(match[4]) };
}

function compareParts(a: number[], b: number[]): number {
	for (let i = 0; i < Math.max(a.length, b.length); i++) {
		const diff = (a[i] ?? 0) - (b[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

/**
 * Finds the commit the patch notes start after. Betas are cut from `main`, so
 * a beta starts after the newest earlier beta. A full release is a squash merge
 * into `prod`, whose history does not hold the `main` commits it ships, so it
 * starts after the newest beta of an earlier version (the betas before the
 * last full release), and the range runs on `main`.
 * @param tags Existing release tags.
 * @param version The version being released.
 * @param channel The channel it is released on.
 * @returns The commit SHA, or null when there is no earlier release to start after.
 */
export function previousReleaseSha(tags: TagRef[], version: string, channel: Channel): string | null {
	const current = parseVersion({ ref: `refs/tags/${TAG_PREFIX}${version}`, sha: "" });
	if (!current) return null;
	const key = (v: ParsedVersion) => [...v.parts, v.beta ?? 0];
	const betas = tags.map(parseVersion).filter((v): v is ParsedVersion => v !== null && v.beta !== null);
	const earlier =
		channel === "stable"
			? betas.filter((v) => compareParts(v.parts, current.parts) < 0)
			: betas.filter((v) => compareParts(key(v), key(current)) < 0);
	earlier.sort((a, b) => compareParts(key(b), key(a)));
	return earlier[0]?.sha ?? null;
}

/**
 * Builds the `git log` arguments that list the commit messages a release ships.
 * @param base The commit to start after, or null to take the newest commits only.
 * @param head The commit to end at.
 * @returns The arguments, without `git` itself.
 */
export function commitLogArgs(base: string | null, head: string): string[] {
	return ["log", `--max-count=${MAX_COMMITS}`, `--format=%s%n%n%b%n${COMMIT_SEPARATOR}`, base ? `${base}..${head}` : head];
}

/**
 * Cuts the commit log down to `MAX_COMMIT_CHARS`, keeping whole commits from the newest.
 * @param log The output of `git log` with `commitLogArgs`.
 * @returns The trimmed log, commits separated by blank lines.
 */
export function trimCommitLog(log: string): string {
	const commits = log
		.split(COMMIT_SEPARATOR)
		.map((commit) => commit.trim())
		.filter(Boolean);
	const kept: string[] = [];
	let size = 0;
	for (const commit of commits) {
		if (size + commit.length > MAX_COMMIT_CHARS) break;
		kept.push(commit);
		size += commit.length + 2;
	}
	const dropped = commits.length - kept.length;
	if (dropped > 0) kept.push(`(${dropped} older commit${dropped === 1 ? "" : "s"} left out.)`);
	return kept.join("\n\n");
}

/** What the model is told to do, before the release's material. */
export const PATCH_NOTES_INSTRUCTIONS = [
	"You write the update notice for a fold-server release. fold-server is a self-hosted command-line server that labs and universities run to fold proteins with Boltz, Chai-1, Protenix, OpenFold3, ESMFold and AlphaFold3. It pairs with the Protein Fold Predictor website.",
	"The people reading it are the admins of those servers, deciding whether and when to update. They see it as plain text in the website's Settings > Fold servers page, so write plain text: short paragraphs and lines starting with \"- \" are fine, but no Markdown headings, tables, links, bold, code blocks or emoji.",
	"Start with one sentence on what the release is about. Then list the changes that matter to them, most important first: new features, fixes, changes in behaviour, anything they must do. Mention website changes only when they affect people who use a fold server. Leave out internal work such as tests, refactors, CI and documentation unless it changes what they see.",
	"Use only what the material below says. Do not guess version numbers, dates or details, and do not add install instructions. Never write a line that starts with \"Emergency update\". Keep it under 250 words. Answer with the notice only.",
].join("\n\n");

/**
 * Builds the prompt for a release's patch notes.
 * @param input What the notes are written from.
 * @returns The prompt, instructions first, then the material.
 */
export function patchNotesPrompt(input: PatchNotesInput): string {
	const kind = input.channel === "stable" ? "a full release" : "a beta (prerelease) for servers on the beta channel";
	return [
		PATCH_NOTES_INSTRUCTIONS,
		`The release is fold-server ${input.version}, ${kind}.`,
		"<pull_request_description>",
		input.pullBody.trim() || "(none)",
		"</pull_request_description>",
		"<commits newest_first=\"true\">",
		input.commits.trim() || "(none)",
		"</commits>",
	].join("\n\n");
}

/**
 * Tidies the model's answer into an update notice: an answer wrapped in a code
 * fence is unwrapped, and lines that would fake the emergency marker or the
 * notice end are dropped (`noticeFromBody`).
 * @param text The model's answer.
 * @returns The notice, or null when nothing usable is left or it is too long.
 */
export function cleanPatchNotes(text: string): string | null {
	const unfenced = text.trim().replace(/^```[^\n]*\n([\s\S]*?)\n```$/, "$1");
	const notice = noticeFromBody(unfenced);
	if (notice === NO_NOTICE || notice.length > MAX_NOTES_CHARS) return null;
	return notice;
}

type OpenAiResponse = {
	status?: string;
	incomplete_details?: { reason?: string } | null;
	error?: { message?: string } | null;
	output?: { type?: string; content?: { type?: string; text?: string }[] }[];
};

type AnthropicResponse = {
	stop_reason?: string;
	content?: { type?: string; text?: string }[];
};

async function errorText(response: Response): Promise<string> {
	const text = await response.text().catch(() => "");
	return `HTTP ${response.status}${text ? `: ${text.slice(0, 300)}` : ""}`;
}

/**
 * Asks the configured provider to write patch notes.
 * @param config The provider, model and key.
 * @param prompt The prompt, from `patchNotesPrompt`.
 * @param fetchImpl The fetch to use; the global one by default.
 * @returns The model's raw answer, or why there is none.
 */
export async function requestPatchNotes(config: PatchNotesConfig, prompt: string, fetchImpl: typeof fetch = fetch): Promise<PatchNotesResult> {
	const signal = AbortSignal.timeout(PATCH_NOTES_TIMEOUT_MS);
	try {
		if (config.provider === "openai") {
			const response = await fetchImpl("https://api.openai.com/v1/responses", {
				method: "POST",
				headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
				body: JSON.stringify({ model: config.model, input: prompt, max_output_tokens: 25_000, store: false }),
				signal,
			});
			if (!response.ok) return { ok: false, reason: `OpenAI answered ${await errorText(response)}` };
			const data = (await response.json()) as OpenAiResponse;
			if (data.status && data.status !== "completed") {
				return { ok: false, reason: `OpenAI response is ${data.status}${data.incomplete_details?.reason ? ` (${data.incomplete_details.reason})` : ""}` };
			}
			const text = (data.output ?? [])
				.filter((item) => item.type === "message")
				.flatMap((item) => item.content ?? [])
				.filter((part) => part.type === "output_text" && typeof part.text === "string")
				.map((part) => part.text)
				.join("");
			return text.trim() ? { ok: true, notes: text } : { ok: false, reason: "OpenAI returned no text" };
		}
		const response = await fetchImpl("https://api.anthropic.com/v1/messages", {
			method: "POST",
			headers: { "Content-Type": "application/json", "x-api-key": config.apiKey, "anthropic-version": "2023-06-01" },
			body: JSON.stringify({ model: config.model, max_tokens: 4_000, messages: [{ role: "user", content: prompt }] }),
			signal,
		});
		if (!response.ok) return { ok: false, reason: `Anthropic answered ${await errorText(response)}` };
		const data = (await response.json()) as AnthropicResponse;
		if (data.stop_reason && data.stop_reason !== "end_turn") return { ok: false, reason: `Anthropic stopped with ${data.stop_reason}` };
		const text = (data.content ?? [])
			.filter((part) => part.type === "text" && typeof part.text === "string")
			.map((part) => part.text)
			.join("");
		return text.trim() ? { ok: true, notes: text } : { ok: false, reason: "Anthropic returned no text" };
	} catch (error) {
		return { ok: false, reason: `the request failed: ${error instanceof Error ? error.message : String(error)}` };
	}
}

/**
 * Reads the provider settings from the environment: `PATCH_NOTES_PROVIDER`
 * (`openai` by default), `PATCH_NOTES_MODEL` (the provider's default when
 * empty) and the provider's key variable.
 * @param env The environment.
 * @returns The config, or why patch notes cannot be written.
 */
export function patchNotesConfig(env: Record<string, string | undefined>): PatchNotesConfig | { error: string } {
	const name = (env.PATCH_NOTES_PROVIDER ?? "").trim().toLowerCase() || "openai";
	const provider = PATCH_NOTES_PROVIDERS.find((candidate) => candidate === name);
	if (!provider) return { error: `PATCH_NOTES_PROVIDER is ${name}, not one of ${PATCH_NOTES_PROVIDERS.join(", ")}` };
	const keyVariable = PATCH_NOTES_KEY_VARIABLES[provider];
	const apiKey = (env[keyVariable] ?? "").trim();
	if (!apiKey) return { error: `${keyVariable} is not set` };
	return { provider, model: (env.PATCH_NOTES_MODEL ?? "").trim() || DEFAULT_PATCH_NOTES_MODELS[provider], apiKey };
}

/**
 * Writes a release's patch notes with AI.
 * @param config The provider, model and key.
 * @param input What the notes are written from.
 * @param fetchImpl The fetch to use; the global one by default.
 * @returns The cleaned update notice, or why there is none.
 */
export async function writePatchNotes(config: PatchNotesConfig, input: PatchNotesInput, fetchImpl: typeof fetch = fetch): Promise<PatchNotesResult> {
	const answer = await requestPatchNotes(config, patchNotesPrompt(input), fetchImpl);
	if (!answer.ok) return answer;
	const notes = cleanPatchNotes(answer.notes);
	return notes ? { ok: true, notes } : { ok: false, reason: "the answer was empty or too long" };
}

if ((import.meta as { main?: boolean }).main) {
	const [tagsFile, pullsFile, notesFile] = process.argv.slice(2);
	const { VERSION: version, CHANNEL: channelName, BRANCH: branch, GITHUB_SHA: commit } = process.env;
	const channel = CHANNELS.find((candidate) => candidate === channelName);
	if (!tagsFile || !pullsFile || !notesFile || !version || !channel || !branch || !commit) {
		console.error(
			"usage: VERSION=<version> CHANNEL=<stable|beta> BRANCH=<branch> GITHUB_SHA=<sha> [EMERGENCY=0|1|2] [GITHUB_REPOSITORY=...] [PATCH_NOTES_PROVIDER=openai|anthropic] [PATCH_NOTES_MODEL=...] bun server/src/patch-notes.ts <tags.jsonl> <pulls.json> <notes.md>",
		);
		process.exit(2);
	}
	const warn = (reason: string) => console.log(`::warning::AI patch notes were not written (${reason}), so the notes use the pull request description.`);
	const config = patchNotesConfig(process.env);
	if ("error" in config) {
		warn(config.error);
		process.exit(0);
	}
	const pull = pullRequestFor(readFileSync(pullsFile, "utf8"), branch);
	const head = channel === "stable" ? (pull?.headSha ?? commit) : commit;
	const base = previousReleaseSha(parseTagLines(readFileSync(tagsFile, "utf8")), version, channel);
	let commits = "";
	try {
		commits = trimCommitLog(execFileSync("git", commitLogArgs(base, head), { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }));
	} catch (error) {
		console.log(`::warning::Could not read the commits since the last release: ${error instanceof Error ? error.message : String(error)}`);
	}
	console.error(`Writing patch notes with ${config.provider} ${config.model} from ${base ?? "the newest commits"} to ${head}.`);
	const result = await writePatchNotes(config, { version, channel, pullBody: pull?.body ?? "", commits });
	if (!result.ok) {
		warn(result.reason);
		process.exit(0);
	}
	const emergency: Emergency = process.env.EMERGENCY === "1" ? 1 : process.env.EMERGENCY === "2" ? 2 : 0;
	writeFileSync(notesFile, releaseNotes(commit, process.env.GITHUB_REPOSITORY ?? "", emergency, result.notes, channel));
	console.error("Wrote AI patch notes.");
}
