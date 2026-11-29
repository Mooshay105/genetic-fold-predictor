import { afterEach, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JobChain } from "../../utils/fold-server-api";
import { BoltzOptions, boltzRunner, findModel, shebangInterpreter } from "./boltz";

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
	case "$1" in --out_dir) out="$2"; shift ;; esac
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
	return { command, accelerator: "cpu", msaServer: false, workDir: join(dir, "work"), ...extra };
}

function alive(pid: number): boolean {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}

test("runs boltz, returns the model and streams its output", async () => {
	const command = fakeBoltz(`echo "Checking input data."
printf 'Predicting 50%%\\r' >&2
mkdir -p "$out/boltz_results_$name/predictions/$name"
cp "$input" "$out/boltz_results_$name/predictions/$name/\${name}_model_0.cif"`);
	const output: string[] = [];
	const exited: string[] = [];
	const run = boltzRunner(options(command, { onOutput: (id, chunk) => output.push(`${id}:${chunk}`), onExit: (id) => exited.push(id) }));

	const text = await run("job1", [protein], new AbortController().signal);

	expect(text).toContain("sequence: MGREE");
	expect(text).toContain("msa: empty");
	expect(output.join("")).toContain("job1:Checking input data.");
	expect(output.join("")).toContain("Predicting 50%");
	expect(exited).toEqual(["job1"]);
	expect(readdirSync(join(dir, "work"))).toEqual([]);
});

test("reports a failed run with the end of boltz's output", async () => {
	const command = fakeBoltz(`echo "line one" >&2
echo "CUDA out of memory" >&2
exit 3`);
	const run = boltzRunner(options(command));

	const error = await run("job2", [protein], new AbortController().signal).catch((caught) => caught as Error);

	expect(error.message).toContain("Boltz exited with code 3.");
	expect(error.message).toContain("CUDA out of memory");
	expect(existsSync(join(dir, "work", "job2"))).toBe(false);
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

test("aborting kills boltz and the processes it started", async () => {
	const pids = join(dir, "pids");
	const command = fakeBoltz(`sleep 30 &
echo $! > "${pids}"
wait`);
	const controller = new AbortController();
	const run = boltzRunner(options(command));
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
