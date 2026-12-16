import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { AddressInfo } from "node:net";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	Fetch,
	NOTICE_END,
	RELEASES_API,
	RELEASE_REPO,
	Release,
	assetName,
	channelOf,
	checksumFor,
	compareVersions,
	emergencyFromNotes,
	emergencyNote,
	installRelease,
	isCompiledBinary,
	mostUrgent,
	betaNumber,
	newestRelease,
	parseChannel,
	pendingUpdate,
	toUpdateCheck,
	updateNotice,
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
		notice: "",
		emergency: 0,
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

test("puts betas before the full release they lead up to", () => {
	expect(compareVersions("0.2.14-beta.1", "0.2.13")).toBeGreaterThan(0);
	expect(compareVersions("0.2.14-beta.2", "0.2.14-beta.1")).toBeGreaterThan(0);
	expect(compareVersions("0.2.14-beta.10", "0.2.14-beta.9")).toBeGreaterThan(0);
	expect(compareVersions("0.2.14", "0.2.14-beta.9")).toBeGreaterThan(0);
	expect(compareVersions("0.2.15-beta.1", "0.2.14")).toBeGreaterThan(0);
	expect(compareVersions("0.2.14-beta.3", "0.2.14-beta.3")).toBe(0);
	expect(compareVersions("0.2.14-dev", "0.2.14-beta.3")).toBeGreaterThan(0);
});

test("orders betas after the older -nK builds they continue from", () => {
	expect(compareVersions("0.2.14-n10", "0.2.14-n9")).toBeGreaterThan(0);
	expect(compareVersions("0.2.14-beta.6", "0.2.14-n5")).toBeGreaterThan(0);
	expect(compareVersions("0.2.14-n5", "0.2.14-beta.6")).toBeLessThan(0);
	expect(compareVersions("0.2.14", "0.2.14-n9")).toBeGreaterThan(0);
});

test("tells betas from full releases", () => {
	expect(betaNumber("0.2.14-beta.12")).toBe(12);
	expect(betaNumber("0.2.14-n12")).toBe(12);
	expect(betaNumber("0.2.14")).toBeNull();
	expect(betaNumber("0.2.14-n")).toBeNull();
	expect(betaNumber("0.2.14-beta")).toBeNull();
	expect(betaNumber("0.2.14-beta.")).toBeNull();
	expect(channelOf("0.2.14-beta.1")).toBe("beta");
	expect(channelOf("0.2.14-n1")).toBe("beta");
	expect(channelOf("0.2.14")).toBe("stable");
	expect(channelOf("0.2.0")).toBe("stable");
});

test("reads channel names, including the old name nightly", () => {
	expect(parseChannel("stable")).toBe("stable");
	expect(parseChannel("beta")).toBe("beta");
	expect(parseChannel("nightly")).toBe("beta");
	expect(parseChannel("Beta")).toBeNull();
	expect(parseChannel("toString")).toBeNull();
	expect(parseChannel(undefined)).toBeNull();
	expect(parseChannel(1)).toBeNull();
});

test("reads a file's hash from SHA256SUMS", () => {
	const hash = "a".repeat(64);
	const sums = `${"b".repeat(64)}  install.sh\n${hash}  fold-server-linux-x64\n`;
	expect(checksumFor(sums, "fold-server-linux-x64")).toBe(hash);
	expect(checksumFor(sums, "fold-server-linux-arm64")).toBeUndefined();
});

test("checks for an update and sums it up for the Settings page", async () => {
	const fetcher: Fetch = async () =>
		Response.json([
			{
				tag_name: "fold-server-v0.2.7",
				html_url: "https://github.com/x/y/releases/tag/fold-server-v0.2.7",
				body: `Faster folds.\n\n${NOTICE_END}\n\nBuilt from abc.`,
				assets: [{ name: "SHA256SUMS", browser_download_url: "https://dl/SHA256SUMS" }, { name: "x" }],
			},
		]);
	const check = toUpdateCheck("0.2.3", "stable", await pendingUpdate("0.2.3", "stable", fetcher, "x"));
	expect(check).toMatchObject({ current: "0.2.3", latest: "0.2.7", available: true, channel: "stable", url: "https://github.com/x/y/releases/tag/fold-server-v0.2.7" });
	expect(check.newer[0]).toMatchObject({ version: "0.2.7", notice: "Faster folds.", emergency: 0, assets: { SHA256SUMS: "https://dl/SHA256SUMS" } });
	expect(toUpdateCheck("0.2.7", "stable", await pendingUpdate("0.2.7", "stable", fetcher, "x"))).toEqual({ current: "0.2.7", latest: "0.2.7", available: false, url: "", channel: "stable", newer: [] });
	expect(toUpdateCheck("0.2.0", "beta", { release: null, emergency: 0, newer: [] })).toMatchObject({ latest: "0.2.0", available: false, channel: "beta" });
});

test("takes the update notice out of a release's notes", () => {
	expect(updateNotice(`Faster folds.\r\n\r\n- Less RAM\r\n\r\n${NOTICE_END}\r\n\r\nBuilt from abc.`)).toBe("Faster folds.\n\n- Less RAM");
	expect(updateNotice(`${emergencyNote(2)}\n\nFixes a crash.\n\n${NOTICE_END}\n`)).toBe("Fixes a crash.");
	expect(updateNotice("Built from abc.\n\nInstall or update:")).toBe("");
	expect(updateNotice(null)).toBe("");
	expect(updateNotice(undefined)).toBe("");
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
	expect(emergencyFromNotes("A notice that quotes\nEmergency update: level 1")).toBe(0);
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
		{ tag_name: "fold-server-v0.2.11-n1", body: emergencyNote(1), prerelease: true },
		{ tag_name: "fold-server-v0.2.8", body: `${emergencyNote(2)}\n\nBuilt from b.` },
		{ tag_name: "fold-server-v0.2.5", body: emergencyNote(1) },
		{ tag_name: "", body: emergencyNote(1) },
	];
	const urls: string[] = [];
	const fetcher: Fetch = async (url) => {
		urls.push(url);
		return Response.json(releases);
	};
	const behind = await pendingUpdate("0.2.4", "stable", fetcher, "https://api.example.com/releases");
	expect(behind.release?.version).toBe("0.2.9");
	expect(behind.emergency).toBe(1);
	expect(behind.newer.map((release) => release.version)).toEqual(["0.2.9", "0.2.8", "0.2.5"]);
	expect(urls).toEqual(["https://api.example.com/releases"]);
	const past = await pendingUpdate("0.2.7", "stable", fetcher, "https://api.example.com/releases");
	expect(past).toMatchObject({ release: { version: "0.2.9" }, emergency: 2 });
	expect(await pendingUpdate("0.2.9", "stable", fetcher, "https://api.example.com/releases")).toEqual({ release: null, emergency: 0, newer: [] });
	const beta = await pendingUpdate("0.2.9", "beta", fetcher, "https://api.example.com/releases");
	expect(beta).toMatchObject({ release: { version: "0.2.11-n1" }, emergency: 1 });
	expect(await pendingUpdate("0.2.11-n1", undefined, fetcher, "x")).toEqual({ release: null, emergency: 0, newer: [] });
	expect(await pendingUpdate("0.2.0", "stable", async () => Response.json({}), "x")).toEqual({ release: null, emergency: 0, newer: [] });
	await expect(pendingUpdate("0.2.0", "stable", async () => new Response("", { status: 403 }), "x")).rejects.toThrow("HTTP 403");
});

test("reads more pages of releases until it reaches the running version", async () => {
	const oldBetas = Array.from({ length: 100 }, (_, i) => ({ tag_name: `fold-server-v0.2.15-n${100 - i}`, prerelease: true }));
	const pages: Record<string, unknown[]> = {
		"https://api.example.com/releases?per_page=100": oldBetas,
		"https://api.example.com/releases?per_page=100&page=2": [{ tag_name: "fold-server-v0.2.15-n1", prerelease: true }, { tag_name: "fold-server-v0.2.14" }, ...oldBetas.slice(2)],
		"https://api.example.com/releases?per_page=100&page=3": [{ tag_name: "fold-server-v0.2.13" }],
	};
	const urls: string[] = [];
	const fetcher: Fetch = async (url) => {
		urls.push(url);
		return Response.json(pages[url] ?? []);
	};
	const stable = await pendingUpdate("0.2.13", "stable", fetcher, "https://api.example.com/releases?per_page=100");
	expect(stable.release?.version).toBe("0.2.14");
	expect(urls).toHaveLength(3);
	urls.length = 0;
	const beta = await pendingUpdate("0.2.14", "beta", fetcher, "https://api.example.com/releases?per_page=100");
	expect(beta.release?.version).toBe("0.2.15-n100");
	expect(beta.newer).toHaveLength(100);
	expect(urls).toHaveLength(2);
	urls.length = 0;
	await pendingUpdate("0.0.0", "stable", async (url) => {
		urls.push(url);
		return Response.json(oldBetas);
	}, "x");
	expect(urls).toEqual(["x", "x?page=2", "x?page=3", "x?page=4", "x?page=5"]);
});

test("finds the newest release on a channel for switching to it", async () => {
	const fetcher: Fetch = async () =>
		Response.json([{ tag_name: "fold-server-v0.2.15-beta.3", prerelease: true }, { tag_name: "fold-server-v0.2.15-n2", prerelease: true }, { tag_name: "fold-server-v0.2.14" }]);
	expect((await newestRelease("stable", fetcher, "x"))?.version).toBe("0.2.14");
	expect((await newestRelease("beta", fetcher, "x"))?.version).toBe("0.2.15-beta.3");
	expect((await pendingUpdate("0.2.15-n2", undefined, fetcher, "x")).release?.version).toBe("0.2.15-beta.3");
	expect(await newestRelease("stable", async () => Response.json([]), "x")).toBeNull();
});

test("stages installs to unique exclusive files and cleans up on failure", async () => {
	const target = join(dir, "fold-server");
	const unrelated = `${target}.new`;
	writeFileSync(target, "old");
	writeFileSync(unrelated, "keep-me");
	const binary = fakeBinary("0.2.9");
	const fetcher = serve({ "fold-server-linux-x64": binary, SHA256SUMS: `${sha(binary)}  fold-server-linux-x64\n` });

	const [first, second] = await Promise.all([
		installRelease(release("0.2.9"), target, fetcher, "linux", "x64"),
		installRelease(release("0.2.9"), target, fetcher, "linux", "x64"),
	]);
	expect(first).toBe("0.2.9");
	expect(second).toBe("0.2.9");
	expect(readFileSync(unrelated, "utf8")).toBe("keep-me");

	const broken = fakeBinary("0.0.1");
	const badFetcher = serve({ "fold-server-linux-x64": broken, SHA256SUMS: `${sha(broken)}  fold-server-linux-x64\n` });
	await expect(installRelease(release("0.2.9"), target, badFetcher, "linux", "x64")).rejects.toThrow("did not run");
	expect(readdirSync(dir).sort()).toEqual(["fold-server", "fold-server.new"]);
});

test("passes timeout AbortSignals to release-list and download fetches", async () => {
	const listSignals: (AbortSignal | undefined)[] = [];
	await pendingUpdate(
		"0.2.0",
		"stable",
		async (_url, init) => {
			listSignals.push(init?.signal);
			return Response.json([]);
		},
		"https://api.example.com/releases",
	);
	expect(listSignals).toHaveLength(1);
	expect(listSignals[0]).toBeInstanceOf(AbortSignal);

	const downloadSignals: (AbortSignal | undefined)[] = [];
	const target = join(dir, "fold-server");
	const binary = fakeBinary("0.2.9");
	const files: Record<string, Buffer | string> = {
		"fold-server-linux-x64": binary,
		SHA256SUMS: `${sha(binary)}  fold-server-linux-x64\n`,
	};
	await installRelease(
		release("0.2.9"),
		target,
		async (url, init) => {
			downloadSignals.push(init?.signal);
			const name = url.split("/").pop() ?? "";
			return new Response(files[name]);
		},
		"linux",
		"x64",
	);
	expect(downloadSignals).toHaveLength(2);
	expect(downloadSignals.every((signal) => signal instanceof AbortSignal)).toBe(true);
});

test("looks for releases in the renamed repository", () => {
	expect(RELEASE_REPO).toBe("Mooshay105/protein-fold-predictor");
	expect(RELEASES_API).toBe("https://api.github.com/repos/Mooshay105/protein-fold-predictor/releases?per_page=100");
});

test("an installed server that still asks the old repository follows GitHub's redirect to the update", async () => {
	const name = assetName("linux", "x64") ?? "";
	const server = createServer((request, response) => {
		const url = request.url ?? "";
		if (url.startsWith("/repos/Mooshay105/genetic-fold-predictor/")) {
			response.writeHead(301, { Location: url.replace("genetic-fold-predictor", "protein-fold-predictor") });
			response.end();
			return;
		}
		if (url.startsWith("/repos/Mooshay105/protein-fold-predictor/releases")) {
			response.writeHead(200, { "Content-Type": "application/json" });
			response.end(JSON.stringify([
				{
					tag_name: "fold-server-v2.0.0",
					html_url: "https://github.com/Mooshay105/protein-fold-predictor/releases/tag/fold-server-v2.0.0",
					body: "",
					assets: [{ name, browser_download_url: `https://github.com/Mooshay105/protein-fold-predictor/releases/download/fold-server-v2.0.0/${name}` }],
				},
			]));
			return;
		}
		response.writeHead(404);
		response.end();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	try {
		const { port } = server.address() as AddressInfo;
		const oldApi = `http://127.0.0.1:${port}/repos/Mooshay105/genetic-fold-predictor/releases?per_page=100`;
		const pending = await pendingUpdate("1.0.0", "stable", fetch, oldApi);
		expect(pending.release?.version).toBe("2.0.0");
		expect(pending.release?.assets[name]).toBe(`https://github.com/Mooshay105/protein-fold-predictor/releases/download/fold-server-v2.0.0/${name}`);
	} finally {
		await new Promise((resolve) => server.close(resolve));
	}
});

test("install.sh downloads from the same repository as fold-server update", () => {
	expect(readFileSync(new URL("../install.sh", import.meta.url), "utf8")).toContain(`REPO="${RELEASE_REPO}"`);
});

test("servers on 1.0 see 2.0.0 as an update on both channels", () => {
	expect(compareVersions("2.0.0", "1.0.0")).toBeGreaterThan(0);
	expect(compareVersions("2.0.0-beta.1", "1.0.1-beta.5")).toBeGreaterThan(0);
	expect(compareVersions("2.0.0", "2.0.0-beta.1")).toBeGreaterThan(0);
});
