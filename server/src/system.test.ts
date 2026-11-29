import { expect, test } from "bun:test";
import { CpuInfo } from "node:os";
import { SystemSource, cpuPercent, cpuTimes, createStatsSampler, parseMeminfo, readMeminfo } from "./system";

function core(busy: number, idle: number): CpuInfo {
	return { model: "test", speed: 1000, times: { user: busy, nice: 0, sys: 0, idle, irq: 0 } };
}

const MEMINFO = [
	"MemTotal:       16000000 kB",
	"MemFree:         1000000 kB",
	"MemAvailable:    4000000 kB",
	"SwapTotal:       8000000 kB",
	"SwapFree:        6000000 kB",
].join("\n");

test("sums CPU times over every core", () => {
	expect(cpuTimes([core(100, 300), { ...core(0, 0), times: { user: 1, nice: 2, sys: 3, idle: 4, irq: 5 } }])).toEqual({
		idle: 304,
		total: 415,
	});
});

test("works out the busy share between two samples", () => {
	expect(cpuPercent({ idle: 100, total: 200 }, { idle: 150, total: 400 })).toBe(75);
	expect(cpuPercent({ idle: 100, total: 200 }, { idle: 300, total: 400 })).toBe(0);
	expect(cpuPercent({ idle: 100, total: 200 }, { idle: 100, total: 200 })).toBeNull();
});

test("reads RAM and swap from /proc/meminfo", () => {
	expect(parseMeminfo(MEMINFO)).toEqual({
		total: 16000000 * 1024,
		available: 4000000 * 1024,
		swapTotal: 8000000 * 1024,
		swapFree: 6000000 * 1024,
	});
	expect(parseMeminfo("MemTotal: 100 kB\nMemAvailable: 50 kB")).toEqual({
		total: 102400,
		available: 51200,
		swapTotal: 0,
		swapFree: 0,
	});
	expect(parseMeminfo("MemTotal: 100 kB")).toBeNull();
});

test("reads /proc/meminfo, or null where there is none", () => {
	const text = readMeminfo();
	if (process.platform === "linux") expect(text).toContain("MemTotal:");
	else expect(text).toBeNull();
});

function fakeSource(overrides: Partial<SystemSource> = {}) {
	let now = 0;
	let busy = 0;
	let idle = 0;
	const source: SystemSource = {
		cpus: () => [core(busy, idle), core(busy, idle)],
		meminfo: () => MEMINFO,
		totalmem: () => 1000,
		freemem: () => 250,
		loadavg: () => [1.5, 1, 0.5],
		now: () => now,
		...overrides,
	};
	return {
		source,
		advance(ms: number, busyMs: number, idleMs: number) {
			now += ms;
			busy += busyMs;
			idle += idleMs;
		},
	};
}

test("measures CPU use between calls at least a second apart", () => {
	const fake = fakeSource();
	const sample = createStatsSampler(fake.source);
	expect(sample().cpuPercent).toBeNull();
	fake.advance(1000, 300, 100);
	expect(sample().cpuPercent).toBe(75);
	fake.advance(500, 100, 300);
	expect(sample().cpuPercent).toBe(75);
	fake.advance(500, 0, 0);
	expect(sample().cpuPercent).toBe(25);
	fake.advance(1000, 0, 0);
	expect(sample().cpuPercent).toBe(25);
});

test("reports cores, load, RAM without cache and swap", () => {
	const sample = createStatsSampler(fakeSource().source);
	expect(sample()).toEqual({
		cores: 2,
		cpuPercent: null,
		load: 1.5,
		memory: { used: 12000000 * 1024, total: 16000000 * 1024 },
		swap: { used: 2000000 * 1024, total: 8000000 * 1024 },
	});
});

test("falls back to os memory figures and no swap without /proc/meminfo", () => {
	const sample = createStatsSampler(fakeSource({ meminfo: () => null, loadavg: () => [] }).source);
	expect(sample()).toMatchObject({ load: 0, memory: { used: 750, total: 1000 }, swap: null });
});

test("shows no swap when the machine has none", () => {
	const sample = createStatsSampler(fakeSource({ meminfo: () => "MemTotal: 100 kB\nMemAvailable: 50 kB" }).source);
	expect(sample().swap).toBeNull();
});

test("reads the real machine by default", () => {
	const stats = createStatsSampler()();
	expect(stats.cores).toBeGreaterThan(0);
	expect(stats.memory.total).toBeGreaterThan(0);
});
