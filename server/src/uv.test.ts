import { afterEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { CommandRunner } from "./engine-install";
import { UV_BUILDS, UV_VERSION, ensureUv, uvEnv, uvManagedPython, uvPath } from "./uv";

const dirs: string[] = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "fold-uv-test-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

const realTar: CommandRunner = async (command, args) => {
	const res = spawnSync(command, args, { encoding: "utf8" });
	return { code: res.status, output: `${res.stdout}${res.stderr}` };
};

function fakeArchive(asset: string): Buffer {
	const src = tempDir();
	mkdirSync(join(src, asset));
	writeFileSync(join(src, asset, "uv"), "#!/bin/sh\necho fake uv\n", { mode: 0o755 });
	const out = join(src, "uv.tar.gz");
	spawnSync("tar", ["-czf", out, "-C", src, asset]);
	return readFileSync(out);
}

function serve(body: Buffer, status = 200) {
	const urls: string[] = [];
	const fetcher = async (url: string) => {
		urls.push(url);
		return new Response(new Uint8Array(body), { status });
	};
	return { urls, fetcher };
}

describe("uv", () => {
	test("keeps uv, its Pythons and its cache inside the data directory", () => {
		expect(uvPath("/data")).toBe(`/data/tools/uv-${UV_VERSION}/uv`);
		expect(uvEnv("/data")).toEqual({
			UV_PYTHON_INSTALL_DIR: "/data/tools/python",
			UV_CACHE_DIR: "/data/tools/uv-cache",
			UV_PYTHON_PREFERENCE: "only-managed",
		});
		expect(Object.keys(UV_BUILDS).sort()).toEqual(["darwin-arm64", "darwin-x64", "linux-arm64", "linux-x64"]);
		for (const build of Object.values(UV_BUILDS)) expect(build.sha256).toMatch(/^[0-9a-f]{64}$/);
	});

	test("ensureUv downloads the pinned release, checks it and unpacks only uv", async () => {
		const dir = tempDir();
		const archive = fakeArchive("uv-test-build");
		const builds = { "linux-x64": { asset: "uv-test-build", sha256: createHash("sha256").update(archive).digest("hex") } };
		const { urls, fetcher } = serve(archive);
		const path = await ensureUv(dir, { run: realTar, fetcher, platform: "linux", arch: "x64", builds });
		expect(path).toBe(uvPath(dir));
		expect(readFileSync(path, "utf8")).toContain("fake uv");
		expect(urls).toEqual([`https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/uv-test-build.tar.gz`]);
		expect(readdirSync(join(dir, "tools"))).toEqual([`uv-${UV_VERSION}`]);
		expect(await ensureUv(dir, { run: realTar, fetcher, platform: "linux", arch: "x64", builds })).toBe(path);
		expect(urls).toHaveLength(1);
	});

	test("ensureUv refuses a download whose checksum does not match, and unknown platforms", async () => {
		const dir = tempDir();
		const { fetcher } = serve(fakeArchive("uv-x86_64-unknown-linux-gnu"));
		await expect(ensureUv(dir, { run: realTar, fetcher, platform: "linux", arch: "x64" })).rejects.toThrow("checksum");
		expect(existsSync(uvPath(dir))).toBe(false);
		await expect(ensureUv(dir, { run: realTar, fetcher, platform: "sunos", arch: "x64" })).rejects.toThrow("no uv build for sunos-x64");
		await expect(ensureUv(dir, { run: realTar, fetcher: serve(Buffer.from(""), 404).fetcher, platform: "linux", arch: "x64" })).rejects.toThrow("404");
	});

	test("ensureUv cleans up when the archive has no uv in it", async () => {
		const dir = tempDir();
		const archive = fakeArchive("something-else");
		const builds = { "linux-x64": { asset: "uv-test-build", sha256: createHash("sha256").update(archive).digest("hex") } };
		await expect(ensureUv(dir, { run: realTar, fetcher: serve(archive).fetcher, platform: "linux", arch: "x64", builds })).rejects.toThrow("could not unpack uv");
		expect(readdirSync(join(dir, "tools"))).toEqual([]);
	});

	test("uvManagedPython installs then finds the Python, with uv kept inside the data directory", async () => {
		const calls: { args: string[]; env?: Record<string, string> }[] = [];
		const run: CommandRunner = async (_command, args, env) => {
			calls.push({ args, env });
			if (args[1] === "find") return { code: 0, output: "/data/tools/python/cpython-3.12/bin/python3.12\n" };
			return { code: 0, output: "Installed Python 3.12" };
		};
		expect(await uvManagedPython("/uv", "3.12", "/data", run)).toEqual({ python: "/data/tools/python/cpython-3.12/bin/python3.12" });
		expect(calls.map((c) => c.args.join(" "))).toEqual(["python install 3.12", "python find 3.12"]);
		for (const call of calls) expect(call.env).toEqual(uvEnv("/data"));

		const offline: CommandRunner = async () => ({ code: 2, output: "error: Failed to download\nnetwork unreachable\n" });
		const failed = await uvManagedPython("/uv", "3.11", "/data", offline);
		expect("error" in failed && failed.error).toContain("could not download Python 3.11");
		const missing: CommandRunner = async (_c, args) => (args[1] === "find" ? { code: 2, output: "No interpreter found" } : { code: 0, output: "" });
		const notFound = await uvManagedPython("/uv", "3.11", "/data", missing);
		expect("error" in notFound && notFound.error).toContain("could not find it");
	});
});
