import { afterEach, beforeEach, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	COMMIT_SEPARATOR,
	DEFAULT_PATCH_NOTES_MODELS,
	MAX_COMMIT_CHARS,
	MAX_NOTES_CHARS,
	PATCH_NOTES_INSTRUCTIONS,
	PatchNotesConfig,
	cleanPatchNotes,
	commitLogArgs,
	patchNotesConfig,
	patchNotesPrompt,
	previousReleaseSha,
	requestPatchNotes,
	trimCommitLog,
	writePatchNotes,
} from "./patch-notes";
import { TagRef, pullRequestFor } from "./release";
import { NOTICE_END, emergencyNote } from "./update";

const tag = (version: string, sha: string): TagRef => ({ ref: `refs/tags/fold-server-v${version}`, sha });

const openai: PatchNotesConfig = { provider: "openai", model: "test-model", apiKey: "sk-test" };
const anthropic: PatchNotesConfig = { provider: "anthropic", model: "claude-test", apiKey: "ak-test" };

type Call = { url: string; init: RequestInit };

function stubFetch(respond: (call: Call) => Response | Promise<Response>): { fetch: typeof fetch; calls: Call[] } {
	const calls: Call[] = [];
	const impl = (async (url: string | URL | Request, init?: RequestInit) => {
		const call = { url: String(url), init: init ?? {} };
		calls.push(call);
		return respond(call);
	}) as typeof fetch;
	return { fetch: impl, calls };
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

const openAiAnswer = (text: string) =>
	json({
		status: "completed",
		output: [
			{ type: "reasoning", content: [] },
			{ type: "message", content: [{ type: "output_text", text }] },
		],
	});

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-patch-notes-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

test("starts a beta's notes after the newest earlier beta", () => {
	const tags = [tag("1.0.0", "full0"), tag("1.0.1-beta.1", "b1"), tag("1.0.1-n2", "b2"), tag("1.0.1-beta.3", "b3"), tag("0.9.9-beta.9", "old")];
	expect(previousReleaseSha(tags, "1.0.1-beta.4", "beta")).toBe("b3");
	expect(previousReleaseSha(tags, "1.0.1-beta.3", "beta")).toBe("b2");
	expect(previousReleaseSha([...tags, tag("1.0.1", "full1")], "1.0.2-beta.1", "beta")).toBe("b3");
	expect(previousReleaseSha([tag("1.0.0", "full0")], "1.0.1-beta.1", "beta")).toBeNull();
});

test("starts a full release's notes after the betas of the earlier version", () => {
	const tags = [tag("1.0.0", "full0"), tag("1.0.0-beta.4", "a4"), tag("1.0.1-beta.1", "b1"), tag("1.0.1-beta.2", "b2"), tag("0.9.0-beta.1", "old")];
	expect(previousReleaseSha(tags, "1.0.1", "stable")).toBe("a4");
	expect(previousReleaseSha(tags, "1.0.0", "stable")).toBe("old");
	expect(previousReleaseSha([tag("1.0.1-beta.1", "b1")], "1.0.1", "stable")).toBeNull();
});

test("ignores tags that are not fold-server releases and versions it cannot read", () => {
	const tags = [{ ref: "refs/tags/other-v1.0.0-beta.1", sha: "x" }, tag("1.0.0-rc.1", "y"), tag("1.0.0-beta.1", "z")];
	expect(previousReleaseSha(tags, "1.0.0-beta.2", "beta")).toBe("z");
	expect(previousReleaseSha(tags, "not-a-version", "beta")).toBeNull();
});

test("lists the commits between two releases, or the newest ones", () => {
	expect(commitLogArgs("aaa", "bbb")).toEqual(["log", "--max-count=200", `--format=%s%n%n%b%n${COMMIT_SEPARATOR}`, "aaa..bbb"]);
	expect(commitLogArgs(null, "bbb").at(-1)).toBe("bbb");
});

test("keeps whole commits from the newest until the log is too long", () => {
	expect(trimCommitLog(`one\n\nbody\n${COMMIT_SEPARATOR}\ntwo\n\n${COMMIT_SEPARATOR}\n`)).toBe("one\n\nbody\n\ntwo");
	const big = "x".repeat(MAX_COMMIT_CHARS - 5);
	expect(trimCommitLog(`${big}\n${COMMIT_SEPARATOR}\nsecond\n${COMMIT_SEPARATOR}\nthird\n${COMMIT_SEPARATOR}`)).toBe(`${big}\n\n(2 older commits left out.)`);
	expect(trimCommitLog(`${big}\n${COMMIT_SEPARATOR}\nsecond is long enough\n${COMMIT_SEPARATOR}`)).toBe(`${big}\n\n(1 older commit left out.)`);
	expect(trimCommitLog("")).toBe("");
});

test("builds a prompt from the pull request and the commits", () => {
	const prompt = patchNotesPrompt({ version: "1.0.1", channel: "stable", pullBody: " Faster folds. ", commits: "feat: x (#3)" });
	expect(prompt.startsWith(PATCH_NOTES_INSTRUCTIONS)).toBe(true);
	expect(prompt).toContain("fold-server 1.0.1, a full release.");
	expect(prompt).toContain("<pull_request_description>\n\nFaster folds.\n\n</pull_request_description>");
	expect(prompt).toContain("feat: x (#3)");
	const beta = patchNotesPrompt({ version: "1.0.1-beta.2", channel: "beta", pullBody: "", commits: "" });
	expect(beta).toContain("a beta (prerelease)");
	expect(beta.match(/\(none\)/g)?.length).toBe(2);
});

test("cleans answers so they cannot fake the emergency marker or the notice end", () => {
	expect(cleanPatchNotes("```text\nFaster folds.\n- Fix\n```")).toBe("Faster folds.\n- Fix");
	expect(cleanPatchNotes(`${emergencyNote(1)}\nReal\n${NOTICE_END}`)).toBe("Real");
	expect(cleanPatchNotes("  \n")).toBeNull();
	expect(cleanPatchNotes(emergencyNote(2))).toBeNull();
	expect(cleanPatchNotes("x".repeat(MAX_NOTES_CHARS + 1))).toBeNull();
});

test("asks OpenAI through the Responses API and reads the message text", async () => {
	const stub = stubFetch(() => openAiAnswer("Notes here."));
	expect(await requestPatchNotes(openai, "prompt", stub.fetch)).toEqual({ ok: true, notes: "Notes here." });
	expect(stub.calls[0].url).toBe("https://api.openai.com/v1/responses");
	expect((stub.calls[0].init.headers as Record<string, string>).Authorization).toBe("Bearer sk-test");
	expect(JSON.parse(String(stub.calls[0].init.body))).toEqual({ model: "test-model", input: "prompt", max_output_tokens: 25_000, store: false });
});

test("reports OpenAI failures instead of notes", async () => {
	const status = (response: () => Response) => requestPatchNotes(openai, "p", stubFetch(response).fetch);
	expect(await status(() => new Response("bad key", { status: 401 }))).toEqual({ ok: false, reason: "OpenAI answered HTTP 401: bad key" });
	expect(await status(() => json({ status: "incomplete", incomplete_details: { reason: "max_output_tokens" } }))).toEqual({
		ok: false,
		reason: "OpenAI response is incomplete (max_output_tokens)",
	});
	expect(await status(() => json({ status: "failed" }))).toEqual({ ok: false, reason: "OpenAI response is failed" });
	expect(await status(() => json({ status: "completed", output: [{ type: "message", content: [{ type: "refusal" }] }] }))).toEqual({
		ok: false,
		reason: "OpenAI returned no text",
	});
	expect(await status(() => json({}))).toEqual({ ok: false, reason: "OpenAI returned no text" });
	const thrown = await requestPatchNotes(openai, "p", (async () => {
		throw new Error("offline");
	}) as unknown as typeof fetch);
	expect(thrown).toEqual({ ok: false, reason: "the request failed: offline" });
	const thrownText = await requestPatchNotes(openai, "p", (async () => {
		throw "down";
	}) as unknown as typeof fetch);
	expect(thrownText).toEqual({ ok: false, reason: "the request failed: down" });
});

test("asks Anthropic through the Messages API", async () => {
	const stub = stubFetch(() => json({ stop_reason: "end_turn", content: [{ type: "text", text: "Claude " }, { type: "text", text: "notes." }] }));
	expect(await requestPatchNotes(anthropic, "prompt", stub.fetch)).toEqual({ ok: true, notes: "Claude notes." });
	expect(stub.calls[0].url).toBe("https://api.anthropic.com/v1/messages");
	const headers = stub.calls[0].init.headers as Record<string, string>;
	expect(headers["x-api-key"]).toBe("ak-test");
	expect(headers["anthropic-version"]).toBe("2023-06-01");
	expect(JSON.parse(String(stub.calls[0].init.body))).toEqual({ model: "claude-test", max_tokens: 4_000, messages: [{ role: "user", content: "prompt" }] });
});

test("reports Anthropic failures instead of notes", async () => {
	const status = (response: () => Response) => requestPatchNotes(anthropic, "p", stubFetch(response).fetch);
	expect(await status(() => new Response("", { status: 529 }))).toEqual({ ok: false, reason: "Anthropic answered HTTP 529" });
	expect(await status(() => json({ stop_reason: "max_tokens", content: [{ type: "text", text: "half" }] }))).toEqual({
		ok: false,
		reason: "Anthropic stopped with max_tokens",
	});
	expect(await status(() => json({ content: [] }))).toEqual({ ok: false, reason: "Anthropic returned no text" });
	expect(await status(() => json({}))).toEqual({ ok: false, reason: "Anthropic returned no text" });
});

test("reads the provider, model and key from the environment", () => {
	expect(patchNotesConfig({ OPENAI_API_KEY: " sk " })).toEqual({ provider: "openai", model: DEFAULT_PATCH_NOTES_MODELS.openai, apiKey: "sk" });
	expect(patchNotesConfig({ PATCH_NOTES_PROVIDER: "Anthropic", PATCH_NOTES_MODEL: " m ", ANTHROPIC_API_KEY: "a", OPENAI_API_KEY: "o" })).toEqual({
		provider: "anthropic",
		model: "m",
		apiKey: "a",
	});
	expect(patchNotesConfig({ PATCH_NOTES_PROVIDER: "", PATCH_NOTES_MODEL: "", OPENAI_API_KEY: "o" })).toMatchObject({ provider: "openai", model: DEFAULT_PATCH_NOTES_MODELS.openai });
	expect(patchNotesConfig({})).toEqual({ error: "OPENAI_API_KEY is not set" });
	expect(patchNotesConfig({ PATCH_NOTES_PROVIDER: "anthropic", OPENAI_API_KEY: "o" })).toEqual({ error: "ANTHROPIC_API_KEY is not set" });
	expect(patchNotesConfig({ PATCH_NOTES_PROVIDER: "gemini" })).toEqual({ error: "PATCH_NOTES_PROVIDER is gemini, not one of openai, anthropic" });
});

test("writes cleaned notes, or says why it could not", async () => {
	const input = { version: "1.0.1", channel: "stable" as const, pullBody: "body", commits: "c" };
	const good = stubFetch(() => openAiAnswer(`${emergencyNote(1)}\nFaster folds.`));
	expect(await writePatchNotes(openai, input, good.fetch)).toEqual({ ok: true, notes: "Faster folds." });
	expect(JSON.parse(String(good.calls[0].init.body)).input).toBe(patchNotesPrompt(input));
	expect(await writePatchNotes(openai, input, stubFetch(() => openAiAnswer(NOTICE_END)).fetch)).toEqual({ ok: false, reason: "the answer was empty or too long" });
	expect(await writePatchNotes(openai, input, stubFetch(() => new Response("", { status: 500 })).fetch)).toEqual({ ok: false, reason: "OpenAI answered HTTP 500" });
});

test("reads the head commit of the pull request", () => {
	expect(pullRequestFor('[{"body":"b","base":{"ref":"prod"},"head":{"sha":"abc"}}]', "prod")).toEqual({ body: "b", labels: [], headSha: "abc" });
	expect(pullRequestFor('[{"body":"b","head":{"sha":""}}]', "prod")).toEqual({ body: "b", labels: [] });
});

test("the command leaves the notes alone and warns when it has no key", () => {
	const script = join(import.meta.dir, "patch-notes.ts");
	const notes = join(dir, "notes.md");
	const tags = join(dir, "tags.jsonl");
	const pulls = join(dir, "pulls.json");
	writeFileSync(notes, "from the pull request\n");
	writeFileSync(tags, "");
	writeFileSync(pulls, "[]");
	const env: Record<string, string> = { PATH: process.env.PATH ?? "", HOME: process.env.HOME ?? "" };
	const usage = spawnSync(process.execPath, [script], { encoding: "utf8", env });
	expect(usage.status).toBe(2);
	expect(usage.stderr).toContain("usage:");
	const run = spawnSync(process.execPath, [script, tags, pulls, notes], {
		encoding: "utf8",
		env: { ...env, VERSION: "1.0.1-beta.1", CHANNEL: "beta", BRANCH: "main", GITHUB_SHA: "abc" },
	});
	expect(run.status).toBe(0);
	expect(run.stdout).toContain("::warning::AI patch notes were not written (OPENAI_API_KEY is not set)");
	expect(readFileSync(notes, "utf8")).toBe("from the pull request\n");
});
