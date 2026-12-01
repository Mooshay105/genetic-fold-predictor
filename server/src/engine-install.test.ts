import { afterEach, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	MANAGED_ENGINE_SPECS,
	installManagedEngines,
	managedEngineBin,
	resolveEngineCommands,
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
			log: (line) => logs.push(line),
			probe: (cmd) => cmd === "python3" || cmd === "boltz",
			run: async (command, args) => {
				calls.push({ command, args });
				if (args.includes("fair-esm[esmfold]")) {
					return { code: 1, output: "ERROR: nvcc not found\n" };
				}
				return { code: 0, output: "Successfully installed" };
			},
		});

		expect(report.skipped).toEqual(["boltz"]);
		expect(report.installed).toEqual(["chai1", "protenix", "openfold3"]);
		expect(report.failed).toHaveLength(1);
		expect(report.failed[0].key).toBe("esmfold");
		expect(report.failed[0].error).toContain("nvcc not found");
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
});
