import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	MANAGED_ENGINE_SPECS,
	installManagedEngines,
	findManagedEngine,
	isOutOfSpace,
	managedEngineBin,
	managedEngineVenvDir,
	missingManagedEngines,
	parseEngineSelection,
	promptForEngines,
	resolveEngineCommands,
	tailError,
} from "./engine-install";

const dirs: string[] = [];

function tempDir(): string {
	const dir = mkdtempSync(join(tmpdir(), "fold-engine-install-test-"));
	dirs.push(dir);
	return dir;
}

afterEach(() => {
	while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe("engine-install", () => {
	test("resolveEngineCommands prefers explicit flags, then PATH, then managed venvs", () => {
		const dir = tempDir();
		const chaiManaged = managedEngineBin(dir, MANAGED_ENGINE_SPECS.find((s) => s.key === "chai1")!);
		const resolved = resolveEngineCommands(
			dir,
			{ boltz: "/custom/boltz" },
			(cmd) => cmd === "protenix" || cmd === chaiManaged,
		);
		expect(resolved.boltz).toBe("/custom/boltz");
		expect(resolved.protenix).toBe("protenix");
		expect(resolved.chai1).toBe(chaiManaged);
		expect(resolved.openfold3).toBe("run_openfold");
		expect(resolved.esmfold).toBe("esm-fold");
		expect(resolved.alphafold3).toBe("alphafold3");
	});

	test("installManagedEngines skips already installed engines and installs missing ones into isolated venvs", async () => {
		const dir = tempDir();
		const calls: { command: string; args: string[] }[] = [];
		const logs: string[] = [];

		const report = await installManagedEngines(dir, {
			only: ["boltz", "chai1", "protenix", "openfold3"],
			log: (line) => logs.push(line),
			probe: (cmd) => cmd === "python3" || cmd === "boltz",
			run: async (command, args) => {
				calls.push({ command, args });
				if (args.includes("openfold3")) {
					return { code: 1, output: "ERROR: no matching distribution\n" };
				}
				return { code: 0, output: "Successfully installed" };
			},
		});

		expect(report.skipped).toEqual(["boltz"]);
		expect(report.installed).toEqual(["chai1", "protenix"]);
		expect(report.failed).toHaveLength(1);
		expect(report.failed[0].key).toBe("openfold3");
		expect(report.failed[0].error).toContain("no matching distribution");
		expect(calls.some((c) => c.command === "python3" && c.args[0] === "-m" && c.args[1] === "venv")).toBe(true);
		expect(calls.some((c) => c.args.includes("chai_lab"))).toBe(true);
		expect(calls.some((c) => c.args.includes("protenix"))).toBe(true);
		expect(calls.some((c) => c.args.includes("openfold3"))).toBe(true);
		expect(logs.length).toBeGreaterThan(0);
	});

	test("installManagedEngines supports filtering with only (including boltz1/boltz2 aliases) and handles missing python3", async () => {
		const dir = tempDir();
		const noPython = await installManagedEngines(dir, {
			only: ["boltz2", "chai1"],
			probe: () => false,
		});
		expect(noPython.installed).toEqual([]);
		expect(noPython.failed.map((f) => f.key)).toEqual(["boltz", "chai1"]);
	});

	test("installManagedEngines installs nothing unless told which engines", async () => {
		const calls: string[] = [];
		const report = await installManagedEngines(tempDir(), {
			probe: () => true,
			run: async (command) => {
				calls.push(command);
				return { code: 0, output: "" };
			},
		});
		expect(report).toEqual({ installed: [], skipped: [], failed: [] });
		expect(calls).toEqual([]);
	});

	test("resolveEngineCommands still finds an ESMFold venv from an earlier release", () => {
		const dir = tempDir();
		const legacy = join(dir, "engines", "esmfold", "bin", "esm-fold");
		expect(resolveEngineCommands(dir, {}, (cmd) => cmd === legacy).esmfold).toBe(legacy);
		expect(resolveEngineCommands(dir, {}, () => false).esmfold).toBe("esm-fold");
	});

	test("ESMFold is not installed automatically", () => {
		expect(MANAGED_ENGINE_SPECS.map((s) => s.key)).toEqual(["boltz", "chai1", "protenix", "openfold3"]);
		expect(findManagedEngine("esmfold")).toBeUndefined();
	});

	test("findManagedEngine accepts keys and aliases", () => {
		expect(findManagedEngine("boltz2")?.key).toBe("boltz");
		expect(findManagedEngine("Boltz1")?.key).toBe("boltz");
		expect(findManagedEngine("chai")?.key).toBe("chai1");
		expect(findManagedEngine("openfold")?.key).toBe("openfold3");
		expect(findManagedEngine("Chai-1")?.key).toBe("chai1");
		expect(findManagedEngine("boltz-2")?.key).toBe("boltz");
		expect(findManagedEngine("openfold-3")?.key).toBe("openfold3");
		expect(findManagedEngine("chai-lab")?.key).toBe("chai1");
		expect(findManagedEngine("nope")).toBeUndefined();
	});

	test("missingManagedEngines lists engines found neither on PATH nor in a managed venv", () => {
		const dir = tempDir();
		const missing = missingManagedEngines(dir, (cmd) => cmd === "boltz");
		expect(missing.map((s) => s.key)).toEqual(["chai1", "protenix", "openfold3"]);
	});

	test("parseEngineSelection reads numbers, names, all and none", () => {
		const choices = MANAGED_ENGINE_SPECS;
		expect(parseEngineSelection("", choices)).toEqual({ chosen: [], unknown: [] });
		expect(parseEngineSelection("none", choices).chosen).toEqual([]);
		expect(parseEngineSelection("all", choices).chosen).toHaveLength(4);
		expect(parseEngineSelection("1, 3", choices).chosen.map((s) => s.key)).toEqual(["boltz", "protenix"]);
		expect(parseEngineSelection("chai protenix chai1", choices).chosen.map((s) => s.key)).toEqual(["chai1", "protenix"]);
		expect(parseEngineSelection("9 foo", choices)).toEqual({ chosen: [], unknown: ["9", "foo"] });
		expect(parseEngineSelection("boltz", [choices[1]]).unknown).toEqual(["boltz"]);
	});

	test("promptForEngines asks again after an unknown answer and installs nothing on an empty answer", async () => {
		const answers = ["wat", "2"];
		const logs: string[] = [];
		const chosen = await promptForEngines(MANAGED_ENGINE_SPECS, async () => answers.shift() ?? "", (line) => logs.push(line));
		expect(chosen.map((s) => s.key)).toEqual(["chai1"]);
		expect(logs.some((line) => line.includes("Not an engine in the list: wat"))).toBe(true);
		expect(await promptForEngines(MANAGED_ENGINE_SPECS, async () => "", () => {})).toEqual([]);
		expect(await promptForEngines([], async () => "all", () => {})).toEqual([]);
	});

	test("tailError prefers lines that name the error over pip's generic closing lines", () => {
		const output = [
			"Building wheel for foo (pyproject.toml): finished with status 'error'",
			"ERROR: Failed building wheel for foo",
			"error: subprocess-exited-with-error",
			"note: This is an issue with the package mentioned above, not pip.",
			"hint: See above for details.",
			"\u2570\u2500> See above for output.",
		].join("\n");
		expect(tailError(output, "x")).toBe("Building wheel for foo (pyproject.toml): finished with status 'error' ERROR: Failed building wheel for foo");
		expect(tailError("", "fallback")).toBe("fallback");
		expect(tailError("just one line", "x")).toBe("just one line");
	});

	test("isOutOfSpace recognises full disks and quotas", () => {
		expect(isOutOfSpace("OSError: [Errno 122] Disk quota exceeded")).toBe(true);
		expect(isOutOfSpace("OSError: [Errno 28] No space left on device")).toBe(true);
		expect(isOutOfSpace("ERROR: no matching distribution")).toBe(false);
	});

	test("installManagedEngines stops and cleans up when the disk is full, and never uses pip's cache", async () => {
		const dir = tempDir();
		const calls: string[][] = [];
		const venv = managedEngineVenvDir(dir, "boltz");
		const report = await installManagedEngines(dir, {
			only: ["boltz", "chai1", "protenix"],
			probe: (cmd) => cmd === "python3",
			run: async (command, args) => {
				calls.push([command, ...args]);
				if (args[0] === "-m") {
					mkdirSync(join(venv, "bin"), { recursive: true });
					writeFileSync(join(venv, "bin", "pip"), "");
					return { code: 0, output: "" };
				}
				return { code: 1, output: "ERROR: Could not install packages due to an OSError: [Errno 122] Disk quota exceeded" };
			},
		});
		expect(calls.find((c) => c[1] === "install")).toContain("--no-cache-dir");
		expect(calls.filter((c) => c[1] === "install")).toHaveLength(1);
		expect(report.installed).toEqual([]);
		expect(report.failed.map((f) => f.key)).toEqual(["boltz", "chai1", "protenix"]);
		expect(report.failed[0].error).toContain("out of disk space");
		expect(report.failed[1].error).toContain("not tried");
		expect(existsSync(venv)).toBe(false);
	});
});
