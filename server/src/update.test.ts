import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	Fetch,
	Release,
	assetName,
	checkForUpdate,
	checksumFor,
	compareVersions,
	emergencyFromNotes,
	emergencyNote,
	installRelease,
	isCompiledBinary,
	latestRelease,
	mostUrgent,
	pendingUpdate,
} from "./update";
import { serviceFromCgroup } from "./restart";

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-update-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function fakeBinary(version: string): Buffer {
	return Buffer.from(`#!/bin/sh\necho ${version}\n`);
}

function sha(data: Buffer): string {
	return createHash("sha256").update(data).digest("hex");
}

function serve(files: Record<string, Buffer | string>): Fetch {
	return async (url) => {
		const name = url.split("/").pop() ?? "";
		const body = files[name];
		return body === undefined ? new Response("missing", { status: 404 }) : new Response(body);
	};
}

function release(version: string): Release {
	const name = assetName("linux", "x64") ?? "";
	return {
		version,
		tag: `fold-server-v${version}`,
		url: "https://example.com/release",
		assets: { [name]: `https://example.com/${name}`, SHA256SUMS: "https://example.com/SHA256SUMS" },
	};
}

test("names the asset for each supported platform", () => {
	expect(assetName("linux", "x64")).toBe("fold-server-linux-x64");
	expect(assetName("darwin", "arm64")).toBe("fold-server-darwin-arm64");
	expect(assetName("win32", "x64")).toBeNull();
	expect(assetName("linux", "ia32")).toBeNull();
});

test("compares versions numerically", () => {
	expect(compareVersions("0.2.10", "0.2.9")).toBeGreaterThan(0);
	expect(compareVersions("0.2.0", "0.2.0")).toBe(0);
	expect(compareVersions("0.1.0", "0.2.1")).toBeLessThan(0);
	expect(compareVersions("0.2.3", "0.2.3-dev")).toBe(0);
});

test("reads a file's hash from SHA256SUMS", () => {
	const hash = "a".repeat(64);
	const sums = `${"b".repeat(64)}  install.sh\n${hash}  fold-server-linux-x64\n`;
	expect(checksumFor(sums, "fold-server-linux-x64")).toBe(hash);
	expect(checksumFor(sums, "fold-server-linux-arm64")).toBeUndefined();
});

test("reads the latest release from GitHub's API", async () => {
	const fetcher: Fetch = async () =>
		Response.json({
			tag_name: "fold-server-v0.2.7",
			html_url: "https://github.com/x/y/releases/tag/fold-server-v0.2.7",
			assets: [{ name: "SHA256SUMS", browser_download_url: "https://dl/SHA256SUMS" }],
		});
	const latest = await latestRelease(fetcher, "https://api.example.com");
	expect(latest.version).toBe("0.2.7");
	expect(latest.assets.SHA256SUMS).toBe("https://dl/SHA256SUMS");
	const check = await checkForUpdate("0.2.3", fetcher);
	expect(check).toMatchObject({ current: "0.2.3", latest: "0.2.7", available: true });
	expect((await checkForUpdate("0.2.7", fetcher)).available).toBe(false);
});

test("installs a verified release over the target", async () => {
	const target = join(dir, "fold-server");
	writeFileSync(target, "old");
	const binary = fakeBinary("0.2.9");
	const fetcher = serve({ "fold-server-linux-x64": binary, SHA256SUMS: `${sha(binary)}  fold-server-linux-x64\n` });
	expect(await installRelease(release("0.2.9"), target, fetcher, "linux", "x64")).toBe("0.2.9");
	expect(readFileSync(target)).toEqual(binary);
});

test("refuses a download whose checksum does not match", async () => {
	const target = join(dir, "fold-server");
	writeFileSync(target, "old");
	const fetcher = serve({ "fold-server-linux-x64": fakeBinary("0.2.9"), SHA256SUMS: `${"0".repeat(64)}  fold-server-linux-x64\n` });
	await expect(installRelease(release("0.2.9"), target, fetcher, "linux", "x64")).rejects.toThrow("checksum mismatch");
	expect(readFileSync(target, "utf8")).toBe("old");
});

test("refuses a binary that reports the wrong version", async () => {
	const target = join(dir, "fold-server");
	writeFileSync(target, "old");
	const binary = fakeBinary("0.0.1");
	const fetcher = serve({ "fold-server-linux-x64": binary, SHA256SUMS: `${sha(binary)}  fold-server-linux-x64\n` });
	await expect(installRelease(release("0.2.9"), target, fetcher, "linux", "x64")).rejects.toThrow("did not run");
	expect(readFileSync(target, "utf8")).toBe("old");
});

test("only compiled binaries can update themselves", () => {
	expect(isCompiledBinary("/$bunfs/root/fold-server")).toBe(true);
	expect(isCompiledBinary("/home/me/genetic-fold-predictor/server/src/cli.ts")).toBe(false);
	expect(isCompiledBinary(undefined)).toBe(false);
});

test("finds the systemd service that runs a process, ignoring scopes", () => {
	expect(serviceFromCgroup("0::/user.slice/user-1000.slice/user@1000.service/app.slice/fold-server.service\n")).toEqual({
		unit: "fold-server.service",
		user: true,
	});
	expect(serviceFromCgroup("0::/system.slice/fold-server.service\n")).toEqual({ unit: "fold-server.service", user: false });
	expect(serviceFromCgroup("0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-gnome-terminal.scope\n")).toBeNull();
	expect(serviceFromCgroup("0::/user.slice/user-1000.slice/user@1000.service\n")).toBeNull();
});

test("reads the emergency level back from the line it writes", () => {
	expect(emergencyFromNotes(`${emergencyNote(1)}\n\nBuilt from abc.`)).toBe(1);
	expect(emergencyFromNotes(emergencyNote(2))).toBe(2);
	expect(emergencyNote(0)).toBe("");
	expect(emergencyFromNotes("Built from abc.\nEmergency update: level 3")).toBe(0);
	expect(emergencyFromNotes("Not an Emergency update: level 1")).toBe(0);
	expect(emergencyFromNotes(null)).toBe(0);
	expect(emergencyFromNotes(undefined)).toBe(0);
});

test("level 1 is more urgent than level 2", () => {
	expect(mostUrgent([2, 1, 0])).toBe(1);
	expect(mostUrgent([0, 2])).toBe(2);
	expect(mostUrgent([0, 0])).toBe(0);
	expect(mostUrgent([])).toBe(0);
});

test("finds the newest release and the most urgent emergency among newer ones", async () => {
	const releases = [
		{ tag_name: "fold-server-v0.2.9", body: "Built from c." },
		{ tag_name: "fold-server-v0.2.10", body: "Built from d.", draft: true },
		{ tag_name: "fold-server-v0.2.11", body: emergencyNote(1), prerelease: true },
		{ tag_name: "fold-server-v0.2.8", body: `${emergencyNote(2)}\n\nBuilt from b.` },
		{ tag_name: "fold-server-v0.2.5", body: emergencyNote(1) },
		{ tag_name: "", body: emergencyNote(1) },
	];
	const urls: string[] = [];
	const fetcher: Fetch = async (url) => {
		urls.push(url);
		return Response.json(releases);
	};
	const behind = await pendingUpdate("0.2.4", fetcher, "https://api.example.com/releases");
	expect(behind.release?.version).toBe("0.2.9");
	expect(behind.emergency).toBe(1);
	expect(urls).toEqual(["https://api.example.com/releases"]);
	const past = await pendingUpdate("0.2.7", fetcher, "https://api.example.com/releases");
	expect(past).toMatchObject({ release: { version: "0.2.9" }, emergency: 2 });
	expect(await pendingUpdate("0.2.9", fetcher, "https://api.example.com/releases")).toEqual({ release: null, emergency: 0 });
	expect(await pendingUpdate("0.2.0", async () => Response.json({}), "x")).toEqual({ release: null, emergency: 0 });
	await expect(pendingUpdate("0.2.0", async () => new Response("", { status: 403 }), "x")).rejects.toThrow("HTTP 403");
});

test("rejects a latest release without a version tag", async () => {
	await expect(latestRelease(async () => Response.json({ tag_name: "" }), "x")).rejects.toThrow("no version tag");
});
