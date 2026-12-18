import { afterEach, beforeEach, expect, test } from "bun:test";
import { mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { canRun, configuredMsaUrl, dataDir, loadConfig, newToken, saveConfig } from "./config";

let dir: string;
const realXdg = process.env.XDG_DATA_HOME;
const realPath = process.env.PATH;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-config-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
	if (realXdg === undefined) delete process.env.XDG_DATA_HOME;
	else process.env.XDG_DATA_HOME = realXdg;
	process.env.PATH = realPath;
});

test("picks the data folder from the flag, then XDG_DATA_HOME, then ~/.local/share", () => {
	expect(dataDir("/srv/fold")).toBe("/srv/fold");
	process.env.XDG_DATA_HOME = "/xdg";
	expect(dataDir()).toBe("/xdg/fold-server");
	process.env.XDG_DATA_HOME = "";
	expect(dataDir()).toBe(join(homedir(), ".local", "share", "fold-server"));
});

test("makes long, URL-safe, unique tokens", () => {
	const tokens = new Set(Array.from({ length: 50 }, newToken));
	expect(tokens.size).toBe(50);
	for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{32}$/);
});

test("stores the config so only its owner can read it", () => {
	const config = loadConfig(join(dir, "data"));
	expect(config.token.length).toBeGreaterThanOrEqual(16);
	expect(statSync(join(dir, "data", "config.json")).mode & 0o777).toBe(0o600);
	expect(statSync(join(dir, "data")).mode & 0o777).toBe(0o700);
});

test("replaces a missing, corrupt or too short token", () => {
	writeFileSync(join(dir, "config.json"), "{ not json");
	const fromCorrupt = loadConfig(dir).token;
	expect(fromCorrupt.length).toBe(32);
	writeFileSync(join(dir, "config.json"), JSON.stringify({ token: "short" }));
	expect(loadConfig(dir).token).not.toBe("short");
});

test("reads a channel saved by an older server as nightly as beta, and drops unknown ones", () => {
	const config = loadConfig(dir);
	writeFileSync(join(dir, "config.json"), JSON.stringify({ ...config, channel: "nightly" }));
	expect(loadConfig(dir).channel).toBe("beta");
	expect(loadConfig(dir, true).channel).toBe("beta");
	writeFileSync(join(dir, "config.json"), JSON.stringify({ ...config, channel: "weekly" }));
	expect(loadConfig(dir).channel).toBeUndefined();
	expect(loadConfig(dir).token).toBe(config.token);
});

test("remembers the public URL, users, telemetry and auditLog across a token rotation", () => {
	const config = loadConfig(dir);
	saveConfig(dir, {
		...config,
		users: { alice: "alice-token-1234567890" },
		publicUrl: "https://imac.example.ts.net",
		channel: "beta",
		name: "iMac",
		installId: "0f8fad5b-d9cb-469f-a165-70867728950e",
		telemetry: false,
		auditLog: false,
	});
	expect(loadConfig(dir).publicUrl).toBe("https://imac.example.ts.net");
	const rotated = loadConfig(dir, true);
	expect(rotated.token).not.toBe(config.token);
	expect(rotated.users).toEqual({ alice: "alice-token-1234567890" });
	expect(rotated.publicUrl).toBe("https://imac.example.ts.net");
	expect(rotated.channel).toBe("beta");
	expect(rotated.name).toBe("iMac");
	expect(rotated.installId).toBe("0f8fad5b-d9cb-469f-a165-70867728950e");
	expect(rotated.telemetry).toBe(false);
	expect(rotated.auditLog).toBe(false);
});

test("finds executables by path or on PATH, and only if they can run", () => {
	const tool = join(dir, "mytool");
	const data = join(dir, "notes.txt");
	writeFileSync(tool, "#!/bin/sh\n", { mode: 0o755 });
	writeFileSync(data, "text", { mode: 0o644 });
	expect(canRun(tool)).toBe(true);
	expect(canRun(data)).toBe(false);
	expect(canRun(join(dir, "missing"))).toBe(false);
	process.env.PATH = `/nonexistent:${dir}`;
	expect(canRun("mytool")).toBe(true);
	expect(canRun("notes.txt")).toBe(false);
	process.env.PATH = "";
	expect(canRun("mytool")).toBe(false);
});

test("server MSA requires both admin opt-in and a valid explicit destination", () => {
	const url = "https://msa.example.test/private";
	expect(configuredMsaUrl(false, url)).toBeUndefined();
	expect(configuredMsaUrl(false)).toBeUndefined();
	expect(configuredMsaUrl(true, url)).toBe(url);
	for (const invalid of [undefined, "", " ", "file:///tmp", "https://", "invalid"]) {
		expect(() => configuredMsaUrl(true, invalid)).toThrow("--msa-server-url");
	}
});
