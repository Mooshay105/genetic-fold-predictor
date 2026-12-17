import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobChain } from "../../utils/fold-server-api";
import { BoltzOptions, LOG_TAIL, boltzRunner, canLimitMemory, findModel, limitMemory, outputTail, parseMemoryLimit, shebangInterpreter } from "./boltz";

const protein: JobChain = { id: "A", type: "protein", sequence: "MGREE" };

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-boltz-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function fakeBoltz(body: string): string {
	const path = join(dir, "boltz");
	writeFileSync(
		path,
		`#!/bin/sh
input="$2"
shift 2
while [ $# -gt 0 ]; do
	case "$1" in --out_dir) out="$2"; shift ;; --cache) cache="$2"; shift ;; esac
	shift
done
name=$(basename "$input" .yaml)
${body}
`,
		{ mode: 0o755 },
	);
	return path;
}

function options(command: string, extra: Partial<BoltzOptions> = {}): BoltzOptions {
	return { command, prepareWeights: async () => dir, accelerator: "cpu", msaServer: false, workDir: join(dir, "work"), ...extra };
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

test("runs Boltz and exposes only structured progress", async () => {
	const command = fakeBoltz(`[ "$cache" = "${dir}" ] || exit 1
echo "Checking input data."
printf 'Predicting 50%%\\r' >&2
mkdir -p "$out/boltz_results_$name/predictions/$name"
cp "$input" "$out/boltz_results_$name/predictions/$name/\${name}_model_0.cif"`);
	const progress: unknown[] = [];
	const run = boltzRunner(options(command));
	const result = await run("job1", [protein], new AbortController().signal, { onProgress: (event) => progress.push(event) });
	const output: string[] = [];
	await boltzRunner(options(command, { onOutput: (id, chunk) => output.push(`${id}:${chunk}`) }))("job5", [protein], new AbortController().signal);
	expect(output.join("")).toContain("job5:Checking input data.");
	expect(output.join("")).toContain("Predicting 50%");

	expect(result.text).toContain('sequence: "MGREE"');
	expect(result.text).toContain("msa: empty");
	expect(result.models).toHaveLength(1);
	expect(result.modelRevision).toMatch(/^boltz-community\/boltz-2@[a-f0-9]{40}$/);
	expect(Object.keys(result.weightsSha256 ?? {})).toContain("boltz2_conf.ckpt");
	expect(progress).toContainEqual({ stage: "predicting", percent: 50 });
	expect(JSON.stringify(progress)).not.toContain("Checking input");
	expect(readdirSync(join(dir, "work"))).toEqual([]);
});

test("keeps the end of the engine output in the failed job's error", async () => {
	const command = fakeBoltz(`echo "line one" >&2
echo "CUDA out of memory" >&2
exit 3`);
	const run = boltzRunner(options(command));

	const error = await run("job2", [protein], new AbortController().signal).catch((caught) => caught as Error);

	expect(error.message).toBe("Boltz exited with code 3. line one\nCUDA out of memory");
	expect(existsSync(join(dir, "work", "job2"))).toBe(false);
});

test("outputTail keeps only the last five non-empty lines", () => {
	expect(outputTail("")).toBe("");
	expect(outputTail("a\r\nb\n\nc\rd\ne\nf\n")).toBe("b\nc\nd\ne\nf");
	expect(LOG_TAIL).toBe(2000);
});

test("reports a run that exits cleanly without a model", async () => {
	const run = boltzRunner(options(fakeBoltz("echo nothing written")));

	const error = await run("job3", [protein], new AbortController().signal).catch((caught) => caught as Error);

	expect(error.message).toContain("Boltz exited with code 0.");
});

test("reports a missing boltz command", async () => {
	const run = boltzRunner(options(join(dir, "no-such-boltz")));

	const error = await run("job4", [protein], new AbortController().signal).catch((caught) => caught as Error);

	expect(error.message).toContain("Could not find");
	expect(error.message).toContain("pip install boltz");
});

for (const memoryLimit of [undefined, "1G"]) {
	test(`aborting kills boltz and the processes it started (memory limit ${memoryLimit ?? "off"})`, async () => {
		if (memoryLimit && !canLimitMemory()) return;
		const pids = join(dir, "pids");
		const command = fakeBoltz(`sleep 30 &
	echo $! > "${pids}"
	wait`);
		const controller = new AbortController();
		const run = boltzRunner(options(command, { memoryLimit }));
		const pending = run("job5", [protein], controller.signal).catch((caught) => caught as Error);
		for (let i = 0; i < 100 && !(existsSync(pids) && readFileSync(pids, "utf8").trim()); i++) await Bun.sleep(20);
		const child = Number(readFileSync(pids, "utf8"));
		expect(child).toBeGreaterThan(0);
		expect(alive(child)).toBe(true);

		controller.abort();
		const error = await pending;

		expect(error.message).toBe("aborted");
		for (let i = 0; i < 50 && alive(child); i++) await Bun.sleep(20);
		expect(alive(child)).toBe(false);
	});
}

test("reports an unreadable model instead of hanging", async () => {
	if (process.getuid?.() === 0) return;
	const command = fakeBoltz(`mkdir -p "$out/p"
touch "$out/p/\${name}_model_0.cif"
chmod 000 "$out/p/\${name}_model_0.cif"`);
	const run = boltzRunner(options(command));

	const error = await run("job6", [protein], new AbortController().signal).catch((caught) => caught as Error);

	expect(error).toBeInstanceOf(Error);
	expect(error.message).toContain("EACCES");
});

test("finds no model in an empty output folder", () => {
	mkdirSync(join(dir, "out", "predictions"), { recursive: true });
	writeFileSync(join(dir, "out", "predictions", "x_model_1.cif"), "");
	expect(findModel(join(dir, "out"))).toBeUndefined();
	expect(findModel(join(dir, "never-created"))).toBeUndefined();
});

test("reads the interpreter from a script's first line", () => {
	const script = join(dir, "script");
	writeFileSync(script, "#!/home/me/env/bin/python3 -u\nprint(1)\n");
	expect(shebangInterpreter(script)).toBe("/home/me/env/bin/python3");
	writeFileSync(script, "print(1)\n");
	expect(shebangInterpreter(script)).toBeUndefined();
	expect(shebangInterpreter(join(dir, "missing"))).toBeUndefined();
});

test("reports a boltz killed by a signal as running out of memory", async () => {
	for (const body of ["kill -9 $$", "kill -15 $$", "exit 137"]) {
		const run = boltzRunner(options(fakeBoltz(body)));

		const error = await run("job7", [protein], new AbortController().signal).catch((caught) => caught as Error);

		expect(error.message).toContain("running out of memory");
		expect(error.message).not.toContain("limit is");
	}
	if (!canLimitMemory()) return;
	const limited = boltzRunner(options(fakeBoltz("kill -9 $$"), { memoryLimit: "6G" }));
	const error = await limited("job7", [protein], new AbortController().signal).catch((caught) => caught as Error);
	expect(error.message).toContain("the RAM limit is 6G");
});

test("reads --max-memory values", () => {
	expect(parseMemoryLimit("75%")).toBe("75%");
	expect(parseMemoryLimit(" 100% ")).toBe("100%");
	expect(parseMemoryLimit("6g")).toBe("6G");
	expect(parseMemoryLimit("1.5G")).toBe("1.5G");
	expect(parseMemoryLimit("8192M")).toBe("8192M");
	expect(parseMemoryLimit("OFF")).toBeUndefined();
	for (const bad of ["", "0%", "101%", "6", "0G", "6GB", "-1G", "lots"]) {
		expect(() => parseMemoryLimit(bad)).toThrow("--max-memory");
	}
});

test("wraps a command in a memory-limited systemd scope only when there is a limit", () => {
	expect(limitMemory("boltz", ["predict", "x"], undefined)).toEqual(["boltz", ["predict", "x"]]);
	expect(limitMemory("boltz", ["predict", "x"], "6G")).toEqual([
		"systemd-run",
		["--user", "--scope", "--quiet", "--collect", "-p", "MemoryMax=6G", "--", "boltz", "predict", "x"],
	]);
});

test("checks whether systemd scopes can be made", () => {
	const calls: string[][] = [];
	const works = canLimitMemory((command, args) => {
		calls.push([command, ...args]);
		return 0;
	});
	expect(works).toBe(process.platform === "linux");
	if (process.platform !== "linux") return;
	expect(calls[0].slice(0, 3)).toEqual(["systemd-run", "--user", "--scope"]);
	expect(calls[0].at(-1)).toBe("true");
	expect(canLimitMemory(() => 1)).toBe(false);
	expect(canLimitMemory(() => null)).toBe(false);
	expect(
		canLimitMemory(() => {
			throw new Error("spawn failed");
		}),
	).toBe(false);
});

function swapFreeBytes(): number {
	try {
		const match = /^SwapFree:\s+(\d+) kB$/m.exec(readFileSync("/proc/meminfo", "utf8"));
		return match ? Number(match[1]) * 1024 : 0;
	} catch {
		return 0;
	}
}

test("a job over the memory limit is moved to swap and still finishes", async () => {
	if (!canLimitMemory() || swapFreeBytes() < 1024 ** 3) return;
	const command = fakeBoltz(`head -c 200000000 /dev/zero | tail > /dev/null || exit 1
mkdir -p "$out/boltz_results_$name/predictions/$name"
cp "$input" "$out/boltz_results_$name/predictions/$name/\${name}_model_0.cif"`);
	const run = boltzRunner(options(command, { memoryLimit: "64M" }));

	const result = await run("job8", [protein], new AbortController().signal);

	expect(result.text).toContain('sequence: "MGREE"');
	expect(alive(process.pid)).toBe(true);
	expect(existsSync(join(dir, "work", "job8"))).toBe(false);
}, 60000);

test("escalates to SIGKILL when an aborted boltz process ignores SIGTERM", async () => {
	const pids = join(dir, "stubborn-pids");
	const command = fakeBoltz(`trap '' TERM
sleep 30 &
echo $! > "${pids}"
wait`);
	const controller = new AbortController();
	const run = boltzRunner(options(command, { abortKillMs: 100 }));
	const pending = run("job9", [protein], controller.signal).catch((caught) => caught as Error);
	for (let i = 0; i < 100 && !(existsSync(pids) && readFileSync(pids, "utf8").trim()); i++) await Bun.sleep(20);
	const child = Number(readFileSync(pids, "utf8"));
	expect(child).toBeGreaterThan(0);
	expect(alive(child)).toBe(true);

	controller.abort();
	const error = await pending;

	expect(error.message).toBe("aborted");
	for (let i = 0; i < 50 && alive(child); i++) await Bun.sleep(20);
	expect(alive(child)).toBe(false);
});
