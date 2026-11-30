import { readFileSync } from "node:fs";
import { CpuInfo, cpus, freemem, loadavg, totalmem } from "node:os";

/** CPU time counters summed over every core, in milliseconds. */
export type CpuTimes = {
	/** Time spent idle. */
	idle: number;
	/** Time spent in every state, idle included. */
	total: number;
};

/** Used and total size of RAM or swap, in bytes. */
export type MemoryUse = {
	/** Bytes in use. */
	used: number;
	/** Bytes in all. */
	total: number;
};

/** How busy the machine is, as the admin status shows it. */
export type SystemStats = {
	/** Number of logical CPU cores. */
	cores: number;
	/** Share of all cores in use since the last sample, 0 to 100, or null before there are two samples. */
	cpuPercent: number | null;
	/** One-minute load average. */
	load: number;
	/** RAM in use, not counting cache the kernel can free. */
	memory: MemoryUse;
	/** Swap in use, or null where it cannot be read (macOS) or there is none. */
	swap: MemoryUse | null;
};

/** What `/proc/meminfo` says about RAM and swap, in bytes. */
export type MemInfo = {
	/** Total RAM. */
	total: number;
	/** RAM that programs can still get, cache included. */
	available: number;
	/** Total swap. */
	swapTotal: number;
	/** Unused swap. */
	swapFree: number;
};

/** What the sampler reads from the machine, so tests can feed it fixed values. */
export type SystemSource = {
	/** Per-core CPU times, as `os.cpus()` returns them. */
	cpus: () => CpuInfo[];
	/** The text of `/proc/meminfo`, or null where there is none. */
	meminfo: () => string | null;
	/** Total RAM in bytes, used when there is no `/proc/meminfo`. */
	totalmem: () => number;
	/** Free RAM in bytes, used when there is no `/proc/meminfo`. */
	freemem: () => number;
	/** Load averages, as `os.loadavg()` returns them. */
	loadavg: () => number[];
	/** The current time in milliseconds. */
	now: () => number;
};

/** Shortest gap between two CPU samples; faster polls reuse the last figure so it does not jump around. */
const MIN_SAMPLE_MS = 1000;

/**
 * Sums the CPU time counters of every core.
 * @param list Per-core CPU info, as `os.cpus()` returns it.
 * @returns Idle and total time across all cores.
 */
export function cpuTimes(list: CpuInfo[]): CpuTimes {
	let idle = 0;
	let total = 0;
	for (const { times } of list) {
		idle += times.idle;
		total += times.user + times.nice + times.sys + times.idle + times.irq;
	}
	return { idle, total };
}

/**
 * Works out how busy the CPU was between two samples.
 * @param before The earlier sample.
 * @param after The later sample.
 * @returns The busy share of all cores, 0 to 100 and rounded, or null when no time passed.
 */
export function cpuPercent(before: CpuTimes, after: CpuTimes): number | null {
	const total = after.total - before.total;
	if (total <= 0) return null;
	const busy = total - (after.idle - before.idle);
	return Math.round(Math.min(100, Math.max(0, (busy / total) * 100)));
}

/**
 * Reads RAM and swap sizes from the text of `/proc/meminfo`.
 * @param text The file's contents.
 * @returns The sizes in bytes, or null when `MemTotal` or `MemAvailable` is missing.
 */
export function parseMeminfo(text: string): MemInfo | null {
	const values = new Map<string, number>();
	for (const line of text.split("\n")) {
		const match = line.match(/^(\w+):\s+(\d+)\s*kB/);
		if (match) values.set(match[1], Number(match[2]) * 1024);
	}
	const total = values.get("MemTotal");
	const available = values.get("MemAvailable");
	if (total === undefined || available === undefined) return null;
	return { total, available, swapTotal: values.get("SwapTotal") ?? 0, swapFree: values.get("SwapFree") ?? 0 };
}

/**
 * Reads `/proc/meminfo`.
 * @returns Its text, or null where it does not exist (macOS).
 */
export function readMeminfo(): string | null {
	try {
		return readFileSync("/proc/meminfo", "utf8");
	} catch {
		return null;
	}
}

/** Reads the real machine. */
const OS_SOURCE: SystemSource = { cpus, meminfo: readMeminfo, totalmem, freemem, loadavg, now: Date.now };

/**
 * Makes a function that reports CPU, RAM and swap use. CPU use is measured
 * between calls, so the first call made at least a second after this one
 * already has a figure.
 * @param source Where to read from; the real machine by default.
 * @returns A function that returns the current stats.
 */
export function createStatsSampler(source: SystemSource = OS_SOURCE): () => SystemStats {
	let last = cpuTimes(source.cpus());
	let lastAt = source.now();
	let percent: number | null = null;
	return () => {
		const list = source.cpus();
		const now = source.now();
		if (now - lastAt >= MIN_SAMPLE_MS) {
			const times = cpuTimes(list);
			percent = cpuPercent(last, times) ?? percent;
			last = times;
			lastAt = now;
		}
		const text = source.meminfo();
		const info = text === null ? null : parseMeminfo(text);
		const memory = info
			? { used: info.total - info.available, total: info.total }
			: { used: source.totalmem() - source.freemem(), total: source.totalmem() };
		const swap = info && info.swapTotal > 0 ? { used: info.swapTotal - info.swapFree, total: info.swapTotal } : null;
		return { cores: list.length, cpuPercent: percent, load: source.loadavg()[0] ?? 0, memory, swap };
	};
}
