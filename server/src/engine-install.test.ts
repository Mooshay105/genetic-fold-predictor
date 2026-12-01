import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	MANAGED_ENGINE_SPECS,
	choosePython,
	installManagedEngines,
	findManagedEngine,
	isOutOfSpace,
	managedEngineBin,
	managedEngineVenvDir,
	missingManagedEngines,
	parseEngineSelection,
	promptForEngines,
	pythonVersion,
	resolveEngineCommands,
	tailError,
} from "./engine-install";

const dirs: string[] = [];

const noDownload = async () => ({ error: "downloads are off in tests" });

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
			managedPython: noDownload,
			only: ["boltz", "chai1", "protenix", "openfold3"],
			log: (line) => logs.push(line),
			probe: (cmd) => cmd === "python3" || cmd === "python3.11" || cmd === "boltz",
			run: async (command, args) => {
				calls.push({ command, args });
				if (args[0] === "-c") return { code: 0, output: command === "python3.11" ? "3.11\n" : "3.12\n" };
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
			managedPython: noDownload,
			only: ["boltz2", "chai1"],
			probe: () => false,
		});
		expect(noPython.installed).toEqual([]);
		expect(noPython.failed.map((f) => f.key)).toEqual(["boltz", "chai1"]);
	});

	test("installManagedEngines installs nothing unless told which engines", async () => {
		const calls: string[] = [];
		const report = await installManagedEngines(tempDir(), {
			managedPython: noDownload,
			probe: () => true,
			run: async (command) => {
				calls.push(command);
				return { code: 0, output: "" };
			},
		});
		expect(report).toEqual({ installed: [], skipped: [], failed: [] });
		expect(calls).toEqual([]);
	});

	test("resolveEngineCommands falls back from a flag that does not run, and keeps it when nothing else does", () => {
		const dir = tempDir();
		const boltzManaged = managedEngineBin(dir, findManagedEngine("boltz")!);
		const resolved = resolveEngineCommands(dir, { boltz: "/home/me/old-env/bin/boltz", chai1: "/gone/chai-lab" }, (cmd) => cmd === boltzManaged);
		expect(resolved.boltz).toBe(boltzManaged);
		expect(resolved.chai1).toBe("/gone/chai-lab");
	});

	test("Protenix is installed only with Python 3.11, the one version all its pinned packages have wheels for", async () => {
		const protenix = findManagedEngine("protenix")!;
		const run = async (command: string) => ({ code: 0, output: command === "python3.11" ? "3.11\n" : "3.12\n" });
		expect(await choosePython(protenix, { run, probe: (cmd) => cmd === "python3.11" || cmd === "python3" })).toEqual({ python: "python3.11" });
		const only312 = await choosePython(protenix, { python: "/uv/python3.12", run, probe: () => true });
		expect("error" in only312 && only312.error).toContain("needs Python 3.11");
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
			managedPython: noDownload,
			only: ["boltz", "chai1", "protenix"],
			probe: (cmd) => cmd === "python3",
			run: async (command, args) => {
				calls.push([command, ...args]);
				if (args[0] === "-c") return { code: 0, output: "3.12\n" };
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

	test("pythonVersion reads major.minor and gives up on a failed run", async () => {
		expect(await pythonVersion(async () => ({ code: 0, output: "3.12\n" }), "python3")).toBe("3.12");
		expect(await pythonVersion(async () => ({ code: 1, output: "3.12\n" }), "python3")).toBeUndefined();
		expect(await pythonVersion(async () => ({ code: -1, output: "spawn python3 ENOENT" }), "python3")).toBeUndefined();
	});

	test("choosePython prefers a supported python3.X over a too-new python3", async () => {
		const boltz = findManagedEngine("boltz")!;
		const versionOf: Record<string, string> = { python3: "3.14", "python3.12": "3.12", "/opt/py311": "3.11" };
		const asked: string[] = [];
		const run = async (command: string) => {
			asked.push(command);
			return versionOf[command] ? { code: 0, output: `${versionOf[command]}\n` } : { code: -1, output: "ENOENT" };
		};
		const versions = new Map<string, string | undefined>();
		expect(await choosePython(boltz, { run, probe: (cmd) => cmd in versionOf, versions })).toEqual({ python: "python3.12" });
		expect(await choosePython(boltz, { run, probe: (cmd) => cmd in versionOf, versions })).toEqual({ python: "python3.12" });
		expect(asked).toEqual(["python3.12"]);
		expect(await choosePython(boltz, { python: "/opt/py311", run, probe: () => false })).toEqual({ python: "/opt/py311" });

		const onlyNew = await choosePython(boltz, { run, probe: (cmd) => cmd === "python3" });
		expect("error" in onlyNew && onlyNew.error).toContain("python3 is 3.14");
		expect("error" in onlyNew && onlyNew.error).toContain("--python");
		const none = await choosePython(boltz, { run, probe: () => false });
		expect("error" in none && none.error).toContain("no python3 was found");
		const broken = await choosePython(boltz, { python: "/nope", run, probe: () => true });
		expect("error" in broken && broken.error).toContain("/nope did not run");
	});

	test("installManagedEngines refuses a Python the engine does not support instead of letting pip build from source", async () => {
		const calls: string[] = [];
		const report = await installManagedEngines(tempDir(), {
			managedPython: noDownload,
			only: ["boltz"],
			probe: (cmd) => cmd === "python3",
			run: async (command, args) => {
				calls.push(`${command} ${args[0]}`);
				return args[0] === "-c" ? { code: 0, output: "3.14\n" } : { code: 0, output: "" };
			},
		});
		expect(report.installed).toEqual([]);
		expect(report.failed[0].error).toContain("needs Python 3.12");
		expect(calls).toEqual(["python3 -c"]);
	});

	test("installManagedEngines keeps pip's temporary files on disk under the data directory, not in /tmp", async () => {
		const dir = tempDir();
		const venv = managedEngineVenvDir(dir, "chai1");
		const envs: (Record<string, string> | undefined)[] = [];
		let tmpExisted = false;
		const report = await installManagedEngines(dir, {
			managedPython: noDownload,
			only: ["chai1"],
			probe: (cmd) => cmd === "python3.12",
			run: async (command, args, env) => {
				if (args[0] === "-c") return { code: 0, output: "3.12\n" };
				envs.push(env);
				if (env?.TMPDIR) tmpExisted = existsSync(env.TMPDIR);
				if (args[0] === "-m") {
					expect(command).toBe("python3.12");
					mkdirSync(join(venv, "bin"), { recursive: true });
					writeFileSync(join(venv, "bin", "pip"), "");
				}
				return { code: 0, output: "" };
			},
		});
		expect(report.installed).toEqual(["chai1"]);
		expect(envs).toHaveLength(2);
		for (const env of envs) expect(env?.TMPDIR).toBe(join(dir, "engines", ".tmp"));
		expect(tmpExisted).toBe(true);
		expect(existsSync(join(dir, "engines", ".tmp"))).toBe(false);
	});

	test("installManagedEngines recreates a half-installed venv built with an unsupported Python", async () => {
		const dir = tempDir();
		const venv = managedEngineVenvDir(dir, "boltz");
		mkdirSync(join(venv, "bin"), { recursive: true });
		writeFileSync(join(venv, "bin", "pip"), "");
		writeFileSync(join(venv, "stale"), "");
		const calls: string[] = [];
		await installManagedEngines(dir, {
			managedPython: noDownload,
			only: ["boltz"],
			probe: (cmd) => cmd === "python3.12",
			run: async (command, args) => {
				calls.push(`${command} ${args[0]}`);
				if (args[0] === "-c") return { code: 0, output: command.startsWith(venv) ? "3.14\n" : "3.12\n" };
				return { code: 0, output: "" };
			},
		});
		expect(existsSync(join(venv, "stale"))).toBe(false);
		expect(calls).toContain("python3.12 -m");
	});

	test("installManagedEngines keeps a working engine's venv when upgrading", async () => {
		const dir = tempDir();
		const spec = findManagedEngine("openfold3")!;
		const venv = managedEngineVenvDir(dir, "openfold3");
		mkdirSync(join(venv, "bin"), { recursive: true });
		writeFileSync(join(venv, "bin", "pip"), "");
		writeFileSync(managedEngineBin(dir, spec), "");
		const report = await installManagedEngines(dir, {
			managedPython: noDownload,
			only: ["openfold3"],
			upgrade: true,
			probe: (cmd) => cmd === "python3.12",
			run: async (command, args) => {
				if (args[0] === "-c") return { code: 0, output: command.startsWith(venv) ? "3.14\n" : "3.12\n" };
				return { code: 0, output: "" };
			},
		});
		expect(report.installed).toEqual(["openfold3"]);
		expect(existsSync(managedEngineBin(dir, spec))).toBe(true);
	});

	test("tailError shows the real cause of a failed source build", () => {
		const output = [
			"  Preparing metadata (pyproject.toml): finished with status 'error'",
			"  error: subprocess-exited-with-error",
			"  \u00d7 Preparing metadata (pyproject.toml) did not run successfully.",
			"  \u2502 exit code: 1",
			"      ../meson.build:1:0: ERROR: Unknown compiler(s): [['cc'], ['gcc'], ['clang']]",
			"      Running `cc --version` gave \"[Errno 2] No such file or directory: 'cc'\"",
			"  note: This error originates from a subprocess, and is likely not a problem with pip.",
			"error: metadata-generation-failed",
			"\u00d7 Encountered error while generating package metadata.",
			"\u2570\u2500> See above for output.",
			"note: This is an issue with the package mentioned above, not pip.",
			"hint: See above for details.",
		].join("\n");
		const tail = tailError(output, "x");
		expect(tail).toContain("Unknown compiler(s)");
		expect(tail).not.toContain("metadata-generation-failed");
	});

	test("installManagedEngines fetches a matching Python once when the system has none, and uses it for every engine that needs it", async () => {
		const dir = tempDir();
		const asked: string[] = [];
		const venvPythons: string[] = [];
		const report = await installManagedEngines(dir, {
			only: ["boltz", "chai1"],
			probe: (cmd) => cmd === "python3",
			managedPython: async (version) => {
				asked.push(version);
				return { python: `/data/tools/python/cpython-${version}/bin/python${version}` };
			},
			run: async (command, args) => {
				if (args[0] === "-c") return { code: 0, output: command === "python3" ? "3.14\n" : "3.12\n" };
				if (args[0] === "-m") venvPythons.push(command);
				return { code: 0, output: "" };
			},
		});
		expect(asked).toEqual(["3.12"]);
		expect(venvPythons).toEqual(["/data/tools/python/cpython-3.12/bin/python3.12", "/data/tools/python/cpython-3.12/bin/python3.12"]);
		expect(report.installed).toEqual(["boltz", "chai1"]);
	});

	test("choosePython reports why fetching a Python failed, and never fetches when --python was given", async () => {
		const boltz = findManagedEngine("boltz")!;
		const run = async () => ({ code: 0, output: "3.14\n" });
		let fetched = 0;
		const managed = async () => {
			fetched += 1;
			return { error: "there is no uv build for sunos-x64" };
		};
		const failed = await choosePython(boltz, { run, probe: (cmd) => cmd === "python3", managed });
		expect("error" in failed && failed.error).toContain("no uv build for sunos-x64");
		await choosePython(boltz, { python: "/opt/py314", run, probe: () => true, managed });
		expect(fetched).toBe(1);
	});
});
