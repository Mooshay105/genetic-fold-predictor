import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandRunner } from "./engine-install";
import type { Fetch } from "./update";

/** uv release fold-server downloads to fetch Python builds the engines support. Pinned, with checksums, and at least two weeks old when chosen. */
export const UV_VERSION = "0.13.8";

/** One downloadable uv build. */
export type UvBuild = {
	/** Release asset name, also the folder inside the archive. */
	asset: string;
	/** SHA-256 of the `.tar.gz` archive, from the release's `.sha256` file. */
	sha256: string;
};

/** uv builds by `<process.platform>-<process.arch>`, with the SHA-256 the uv release publishes for each. */
export const UV_BUILDS: Readonly<Record<string, UvBuild>> = {
	"linux-x64": { asset: "uv-x86_64-unknown-linux-gnu", sha256: "5acfd9177cfecf0bf87578f059728215ccc884388988f55f7a65041b57387d91" },
	"linux-arm64": { asset: "uv-aarch64-unknown-linux-gnu", sha256: "74f2f5c6024d397481db228db8fc25eed420db192243f88438c118e7e013e585" },
	"darwin-x64": { asset: "uv-x86_64-apple-darwin", sha256: "a04c2ffeac28b2003a2c13caf538ab425fcd7def3e4a41571f4a8fb370a66af3" },
	"darwin-arm64": { asset: "uv-aarch64-apple-darwin", sha256: "6b71028a6b904f2ae3340ef52e595512de807d06c0a20eaef2f692581b246558" },
};

/**
 * Returns where fold-server keeps its own copy of uv.
 * @param dataDir `fold-server` data directory.
 * @returns Absolute path to the `uv` executable.
 */
export function uvPath(dataDir: string): string {
	return join(dataDir, "tools", `uv-${UV_VERSION}`, "uv");
}

/**
 * Returns the environment that keeps uv's Pythons and cache inside the data directory and makes it
 * use only the Pythons it manages, never the system's.
 * @param dataDir `fold-server` data directory.
 * @returns Variables to add to uv's environment.
 */
export function uvEnv(dataDir: string): Record<string, string> {
	return {
		UV_PYTHON_INSTALL_DIR: join(dataDir, "tools", "python"),
		UV_CACHE_DIR: join(dataDir, "tools", "uv-cache"),
		UV_PYTHON_PREFERENCE: "only-managed",
	};
}

/**
 * Downloads uv into the data directory unless it is already there, checking the archive's SHA-256
 * against the pinned value before unpacking it with `tar`.
 * @param dataDir `fold-server` data directory.
 * @param options The runner used for `tar`, plus a fetcher, platform and build table for tests.
 * @returns Path to the `uv` executable.
 */
export async function ensureUv(
	dataDir: string,
	options: { run: CommandRunner; fetcher?: Fetch; platform?: string; arch?: string; builds?: Readonly<Record<string, UvBuild>> },
): Promise<string> {
	const target = uvPath(dataDir);
	if (existsSync(target)) return target;
	const key = `${options.platform ?? process.platform}-${options.arch ?? process.arch}`;
	const build = (options.builds ?? UV_BUILDS)[key];
	if (!build) throw new Error(`there is no uv build for ${key}, so fold-server cannot fetch a Python for the engines`);
	const url = `https://github.com/astral-sh/uv/releases/download/${UV_VERSION}/${build.asset}.tar.gz`;
	const response = await (options.fetcher ?? fetch)(url);
	if (!response.ok) throw new Error(`could not download uv (${response.status} from ${url})`);
	const archive = Buffer.from(await response.arrayBuffer());
	const actual = createHash("sha256").update(archive).digest("hex");
	if (actual !== build.sha256) throw new Error("the uv download does not match its checksum, so it was not used");

	const tools = join(dataDir, "tools");
	const staging = join(tools, `.uv-${randomBytes(6).toString("hex")}`);
	mkdirSync(staging, { recursive: true, mode: 0o700 });
	try {
		const archivePath = join(staging, "uv.tar.gz");
		writeFileSync(archivePath, archive);
		const untar = await options.run("tar", ["-xzf", archivePath, "-C", staging]);
		const unpacked = join(staging, build.asset, "uv");
		if (untar.code !== 0 || !existsSync(unpacked)) throw new Error(`could not unpack uv: ${untar.output.trim() || "no uv in the archive"}`);
		mkdirSync(join(tools, `uv-${UV_VERSION}`), { recursive: true, mode: 0o700 });
		renameSync(unpacked, target);
	} finally {
		rmSync(staging, { recursive: true, force: true });
	}
	return target;
}

/**
 * Makes uv download a Python of the given version into the data directory, if it has not already,
 * and returns that interpreter.
 * @param uv Path to the `uv` executable.
 * @param version A `major.minor` version such as `3.12`.
 * @param dataDir `fold-server` data directory.
 * @param run Subprocess runner.
 * @returns The interpreter path, or the error uv gave.
 */
export async function uvManagedPython(
	uv: string,
	version: string,
	dataDir: string,
	run: CommandRunner,
): Promise<{ python: string } | { error: string }> {
	const env = uvEnv(dataDir);
	const install = await run(uv, ["python", "install", version], env);
	if (install.code !== 0) return { error: `uv could not download Python ${version}: ${install.output.trim().split("\n").slice(-2).join(" ")}` };
	const found = await run(uv, ["python", "find", version], env);
	const python = found.code === 0 ? found.output.trim().split("\n").pop()?.trim() : undefined;
	if (!python) return { error: `uv installed Python ${version} but could not find it: ${found.output.trim()}` };
	return { python };
}
