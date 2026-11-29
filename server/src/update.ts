import { createHash } from "node:crypto";
import { chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

/** GitHub repository that publishes fold-server releases. */
export const RELEASE_REPO = "Mooshay105/genetic-fold-predictor";

/** Where release metadata comes from; `FOLD_SERVER_RELEASE_API` overrides it for testing. */
export const RELEASE_API = `https://api.github.com/repos/${RELEASE_REPO}/releases/latest`;

/** Name of the checksum file attached to every release. */
export const CHECKSUM_ASSET = "SHA256SUMS";

/** A published fold-server release. */
export type Release = {
	/** Version, such as `0.2.14`. */
	version: string;
	/** Git tag, such as `fold-server-v0.2.14`. */
	tag: string;
	/** Release page URL. */
	url: string;
	/** Download URL of each attached file, by file name. */
	assets: Record<string, string>;
};

/** Result of comparing the running version with the latest release. */
export type UpdateCheck = {
	/** Version that is running. */
	current: string;
	/** Latest published version. */
	latest: string;
	/** Whether the latest release is newer. */
	available: boolean;
	/** Release page URL. */
	url: string;
};

/** Function used to make HTTP requests, so tests can stub it. */
export type Fetch = (url: string, init?: { headers?: Record<string, string> }) => Promise<Response>;

/**
 * Names the release file that runs on a platform. x64 builds use Bun's
 * baseline target, so they also run on older CPUs without AVX2.
 * @param platform `process.platform`.
 * @param arch `process.arch`.
 * @returns The asset name, or null when no build exists for the platform.
 */
export function assetName(platform: string, arch: string): string | null {
	if (platform !== "linux" && platform !== "darwin") return null;
	if (arch !== "x64" && arch !== "arm64") return null;
	return `fold-server-${platform}-${arch}`;
}

/**
 * Compares two dotted version numbers, ignoring anything after a `-` or `+`.
 * @param a The first version.
 * @param b The second version.
 * @returns A negative number when `a` is older, positive when newer, 0 when equal.
 */
export function compareVersions(a: string, b: string): number {
	const parts = (version: string) => version.split(/[-+]/)[0].split(".").map((part) => Number(part) || 0);
	const left = parts(a);
	const right = parts(b);
	for (let i = 0; i < Math.max(left.length, right.length); i++) {
		const diff = (left[i] ?? 0) - (right[i] ?? 0);
		if (diff !== 0) return diff;
	}
	return 0;
}

/**
 * Finds one file's hash in a `sha256sum` style checksum list.
 * @param sums The checksum file text.
 * @param name The file name to look up.
 * @returns The lower-case hex hash, or undefined when the file is not listed.
 */
export function checksumFor(sums: string, name: string): string | undefined {
	for (const line of sums.split("\n")) {
		const match = line.trim().match(/^([0-9a-fA-F]{64})\s+\*?(.+)$/);
		if (match && match[2] === name) return match[1].toLowerCase();
	}
	return undefined;
}

/**
 * Fetches the latest release from GitHub.
 * @param fetcher The fetch function.
 * @param api The release API URL.
 * @returns The release.
 * @throws Error when GitHub cannot be reached or answers with an error.
 */
export async function latestRelease(fetcher: Fetch = fetch, api = process.env.FOLD_SERVER_RELEASE_API || RELEASE_API): Promise<Release> {
	const response = await fetcher(api, { headers: { Accept: "application/vnd.github+json", "User-Agent": "fold-server" } });
	if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status} when checking for updates.`);
	const data = (await response.json()) as {
		tag_name?: string;
		html_url?: string;
		assets?: { name?: string; browser_download_url?: string }[];
	};
	const tag = data.tag_name ?? "";
	const version = tag.replace(/^fold-server-v/, "").replace(/^v/, "");
	if (version === "") throw new Error("The latest release has no version tag.");
	const assets: Record<string, string> = {};
	for (const asset of data.assets ?? []) {
		if (asset.name && asset.browser_download_url) assets[asset.name] = asset.browser_download_url;
	}
	return { version, tag, url: data.html_url ?? "", assets };
}

/**
 * Checks whether a newer release exists.
 * @param current The running version.
 * @param fetcher The fetch function.
 * @returns The comparison.
 */
export async function checkForUpdate(current: string, fetcher: Fetch = fetch): Promise<UpdateCheck> {
	const release = await latestRelease(fetcher);
	return {
		current,
		latest: release.version,
		available: compareVersions(release.version, current) > 0,
		url: release.url,
	};
}

async function download(fetcher: Fetch, url: string): Promise<Buffer> {
	const response = await fetcher(url, { headers: { "User-Agent": "fold-server" } });
	if (!response.ok) throw new Error(`Download failed with HTTP ${response.status}: ${url}`);
	return Buffer.from(await response.arrayBuffer());
}

/**
 * Downloads a release's binary for this platform, checks its SHA-256 against
 * the release's checksum file and that it runs, then moves it over `target`.
 * The running process keeps working until it restarts.
 * @param release The release to install.
 * @param target Path of the binary to replace.
 * @param fetcher The fetch function.
 * @param platform `process.platform`.
 * @param arch `process.arch`.
 * @returns The installed version.
 * @throws Error when there is no build for this platform, the download fails, or the file is corrupt.
 */
export async function installRelease(
	release: Release,
	target: string,
	fetcher: Fetch = fetch,
	platform: string = process.platform,
	arch: string = process.arch,
): Promise<string> {
	const name = assetName(platform, arch);
	if (!name) throw new Error(`There is no fold-server build for ${platform}-${arch}.`);
	const binaryUrl = release.assets[name];
	const sumsUrl = release.assets[CHECKSUM_ASSET];
	if (!binaryUrl || !sumsUrl) throw new Error(`Release ${release.tag} is missing ${binaryUrl ? CHECKSUM_ASSET : name}.`);

	const [binary, sums] = await Promise.all([download(fetcher, binaryUrl), download(fetcher, sumsUrl)]);
	const expected = checksumFor(sums.toString("utf8"), name);
	if (!expected) throw new Error(`${CHECKSUM_ASSET} does not list ${name}.`);
	const actual = createHash("sha256").update(binary).digest("hex");
	if (actual !== expected) throw new Error(`The downloaded ${name} is corrupt (checksum mismatch).`);

	const staged = `${target}.new`;
	try {
		writeFileSync(staged, binary);
		chmodSync(staged, 0o755);
		const probe = spawnSync(staged, ["--version"], { encoding: "utf8", timeout: 30_000 });
		const reported = (probe.stdout ?? "").trim();
		if (probe.status !== 0 || reported !== release.version) {
			throw new Error(`The new binary did not run (reported "${reported || probe.error?.message || "nothing"}").`);
		}
		renameSync(staged, target);
	} finally {
		rmSync(staged, { force: true });
	}
	return release.version;
}

/**
 * Tells whether this process is a compiled fold-server binary that can
 * replace itself, rather than `bun src/cli.ts` from a checkout.
 * @param main `Bun.main`, the entry point path.
 * @returns True for a compiled binary.
 */
export function isCompiledBinary(main: string | undefined): boolean {
	return main?.startsWith("/$bunfs/") === true || main?.startsWith("B:/~BUN/") === true;
}
