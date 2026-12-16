import { createHash, randomBytes } from "node:crypto";
import { chmodSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

/** GitHub repository that publishes fold-server releases. */
export const RELEASE_REPO = "Mooshay105/genetic-fold-predictor";

/** Where the list of recent releases comes from, newest first; `FOLD_SERVER_RELEASES_API` overrides it for testing. */
export const RELEASES_API = `https://api.github.com/repos/${RELEASE_REPO}/releases?per_page=100`;

/** How many pages of releases to read at most when looking for updates. */
export const MAX_RELEASE_PAGES = 5;

/** Timeout for release-list API requests, in milliseconds. */
const RELEASE_LIST_TIMEOUT_MS = 30_000;

/** Timeout for binary and checksum downloads, in milliseconds. */
const DOWNLOAD_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * Which builds a server follows. `stable` gets full releases built from the
 * `prod` branch, such as `0.2.14`. `beta` also gets the prereleases built
 * from `main`, such as `0.2.14-beta.2`, the second beta on the way to `0.2.14`.
 * Older servers called the beta channel `nightly`; `parseChannel` still
 * accepts that name.
 */
export type Channel = "stable" | "beta";

/** Every channel, for validating `--channel`. */
export const CHANNELS: Channel[] = ["stable", "beta"];

/**
 * Reads a channel name from `--channel` or `config.json`, accepting old names
 * such as `nightly`.
 * @param name The name.
 * @returns The channel, or null when the name is not a channel.
 */
export function parseChannel(name: unknown): Channel | null {
	if (name === "nightly") return "beta";
	return typeof name === "string" && (CHANNELS as string[]).includes(name) ? (name as Channel) : null;
}

/** Line in a release's notes that ends the update notice; the install instructions follow it. */
export const NOTICE_END = "<!-- fold-server: end of update notice -->";

/**
 * How urgent a release is. 0 is a normal release, installed when someone asks.
 * 1 stops running jobs (they go back in the queue) and updates at once, for
 * remote code execution and other security holes. 2 updates as soon as the
 * running job finishes, for bugs such as the server failing half its requests.
 */
export type Emergency = 0 | 1 | 2;

/** Matches the line the release workflow starts an emergency release's notes with. */
export const EMERGENCY_NOTE = /^Emergency update: level ([12])\b/;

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
	/** What changed, from the pull request that made the release; empty for releases made before update notices. */
	notice: string;
	/** Emergency level written in the release's notes. */
	emergency: Emergency;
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
	/** Channel the running server follows. */
	channel: Channel;
	/** Every release newer than the running version, newest first, with its update notice. */
	newer: Release[];
};

/** The newest release above the running version, and how urgently it must be installed. */
export type PendingUpdate = {
	/** The newest release, or null when the running version is the latest. */
	release: Release | null;
	/** The most urgent emergency level of every release newer than the running version. */
	emergency: Emergency;
	/** Every release newer than the running version, newest first. */
	newer: Release[];
};

/** Function used to make HTTP requests, so tests can stub it. */
export type Fetch = (url: string, init?: { headers?: Record<string, string>; signal?: AbortSignal }) => Promise<Response>;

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
 * Reads the beta number from a version such as `0.2.14-beta.2`, or from the
 * older form `0.2.14-n2` that releases before the rename used. Both forms
 * share one count, so `0.2.14-beta.3` follows `0.2.14-n2`.
 * @param version The version.
 * @returns The beta number, or null for a full release.
 */
export function betaNumber(version: string): number | null {
	const match = version.match(/-(?:beta\.|n)(\d+)$/);
	return match ? Number(match[1]) : null;
}

/**
 * Tells which channel a version belongs to, which is the channel a server
 * running it follows.
 * @param version The version.
 * @returns `beta` for a beta such as `0.2.14-beta.2` (or an older `0.2.14-n2`), otherwise `stable`.
 */
export function channelOf(version: string): Channel {
	return betaNumber(version) === null ? "stable" : "beta";
}

/**
 * Compares two dotted version numbers. A beta `x.y.z-beta.K` (or `x.y.z-nK`)
 * comes before the full release `x.y.z` and after beta `K-1`; any other
 * suffix after a `-` or `+` is ignored.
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
	return (betaNumber(a) ?? Infinity) - (betaNumber(b) ?? Infinity) || 0;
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

/** A release as GitHub's API returns it. */
type ReleaseJson = {
	tag_name?: string;
	html_url?: string;
	body?: string | null;
	draft?: boolean;
	prerelease?: boolean;
	assets?: { name?: string; browser_download_url?: string }[];
};

function toRelease(data: ReleaseJson): Release | null {
	const tag = data.tag_name ?? "";
	const version = tag.replace(/^fold-server-v/, "").replace(/^v/, "");
	if (version === "") return null;
	const assets: Record<string, string> = {};
	for (const asset of data.assets ?? []) {
		if (asset.name && asset.browser_download_url) assets[asset.name] = asset.browser_download_url;
	}
	return { version, tag, url: data.html_url ?? "", assets, notice: updateNotice(data.body), emergency: emergencyFromNotes(data.body) };
}

async function getJson(fetcher: Fetch, api: string): Promise<unknown> {
	const response = await fetcher(api, {
		headers: { Accept: "application/vnd.github+json", "User-Agent": "fold-server" },
		signal: AbortSignal.timeout(RELEASE_LIST_TIMEOUT_MS),
	});
	if (!response.ok) throw new Error(`GitHub answered HTTP ${response.status} when checking for updates.`);
	return response.json();
}

/**
 * Reads the emergency level from a release's notes.
 * @param notes The release notes, if any.
 * @returns 1 or 2 for an emergency release, otherwise 0.
 */
export function emergencyFromNotes(notes: string | null | undefined): Emergency {
	const match = notes?.match(EMERGENCY_NOTE);
	return match ? (Number(match[1]) as Emergency) : 0;
}

/**
 * Writes the line that marks a release as an emergency update in its notes,
 * which `emergencyFromNotes` reads back.
 * @param level The emergency level.
 * @returns The line, or an empty string for a normal release.
 */
export function emergencyNote(level: Emergency): string {
	if (level === 1) return "Emergency update: level 1. Running servers stop their jobs (they go back in the queue) and update at once.";
	if (level === 2) return "Emergency update: level 2. Running servers update as soon as the running job finishes.";
	return "";
}

/**
 * Takes the update notice out of a release's notes: the text the release
 * workflow copied from the pull request, without the emergency line before it
 * or the install instructions after it.
 * @param notes The release notes, if any.
 * @returns The notice, or an empty string when the notes have none.
 */
export function updateNotice(notes: string | null | undefined): string {
	const text = (notes ?? "").replace(/\r\n/g, "\n");
	const end = text.indexOf(NOTICE_END);
	if (end === -1) return "";
	const head = text.slice(0, end);
	return (EMERGENCY_NOTE.test(head) ? head.replace(/^[^\n]*/, "") : head).trim();
}

/**
 * Picks the most urgent of several emergency levels: 1 beats 2, and both beat 0.
 * @param levels The levels.
 * @returns The most urgent level, or 0 when there are none.
 */
export function mostUrgent(levels: Emergency[]): Emergency {
	const urgent = levels.filter((level) => level !== 0);
	return urgent.length === 0 ? 0 : (Math.min(...urgent) as Emergency);
}

/** Releases GitHub returns per page of the release list. */
const PAGE_SIZE = 100;

function pageUrl(api: string, page: number): string {
	return page === 1 ? api : `${api}${api.includes("?") ? "&" : "?"}page=${page}`;
}

/**
 * Looks through recent releases on a channel for ones newer than the running
 * version. The stable channel skips betas (GitHub prereleases); the beta
 * channel takes both. An emergency release counts even when a normal
 * release has come out after it, so a server that missed it still updates.
 * Pages are read until one reaches the running version, up to `MAX_RELEASE_PAGES`.
 * @param current The running version.
 * @param channel The channel the server follows.
 * @param fetcher The fetch function.
 * @param api The release list API URL.
 * @returns The newest newer release, the most urgent emergency level among the newer releases, and all of them newest first.
 * @throws Error when GitHub cannot be reached or answers with an error.
 */
export async function pendingUpdate(
	current: string,
	channel: Channel = channelOf(current),
	fetcher: Fetch = fetch,
	api = process.env.FOLD_SERVER_RELEASES_API || RELEASES_API,
): Promise<PendingUpdate> {
	const newer: Release[] = [];
	for (let page = 1; page <= MAX_RELEASE_PAGES; page++) {
		const list = await getJson(fetcher, pageUrl(api, page));
		const items = Array.isArray(list) ? (list as ReleaseJson[]) : [];
		let reachedCurrent = false;
		for (const data of items) {
			if (data.draft || (data.prerelease && channel === "stable")) continue;
			const release = toRelease(data);
			if (!release) continue;
			if (compareVersions(release.version, current) <= 0) reachedCurrent = true;
			else if (!newer.some((seen) => seen.tag === release.tag)) newer.push(release);
		}
		if (reachedCurrent || items.length < PAGE_SIZE) break;
	}
	newer.sort((a, b) => compareVersions(b.version, a.version));
	return { release: newer[0] ?? null, emergency: mostUrgent(newer.map((release) => release.emergency)), newer };
}

/**
 * Sums up a pending update for the admin status in Settings > Fold servers.
 * @param current The running version.
 * @param channel The channel the server follows.
 * @param pending What `pendingUpdate` found.
 * @returns The comparison, with every newer release and its update notice.
 */
export function toUpdateCheck(current: string, channel: Channel, pending: PendingUpdate): UpdateCheck {
	return {
		current,
		latest: pending.release?.version ?? current,
		available: pending.release !== null,
		url: pending.release?.url ?? "",
		channel,
		newer: pending.newer,
	};
}

/**
 * Finds the newest release on a channel, whatever version is running, for
 * switching channels.
 * @param channel The channel.
 * @param fetcher The fetch function.
 * @param api The release list API URL.
 * @returns The newest release, or null when the channel has none.
 * @throws Error when GitHub cannot be reached or answers with an error.
 */
export async function newestRelease(channel: Channel, fetcher: Fetch = fetch, api?: string): Promise<Release | null> {
	return (await pendingUpdate("0.0.0", channel, fetcher, api)).release;
}

async function download(fetcher: Fetch, url: string): Promise<Buffer> {
	const response = await fetcher(url, {
		headers: { "User-Agent": "fold-server" },
		signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
	});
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

	const staged = `${target}.new.${process.pid}.${randomBytes(8).toString("hex")}`;
	try {
		writeFileSync(staged, binary, { flag: "wx", mode: 0o755 });
		chmodSync(staged, 0o755);
		const probe = spawnSync(staged, ["--version"], { encoding: "utf8", timeout: 30_000 });
		const reported = (probe.stdout ?? "").trim();
		if (probe.status !== 0 || reported !== release.version) {
			throw new Error(`The new binary did not run (reported "${reported || probe.error?.message || "nothing"}").`);
		}
		renameSync(staged, target);
	} catch (error) {
		if ((error as NodeJS.ErrnoException)?.code !== "EEXIST") rmSync(staged, { force: true });
		throw error;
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
