import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assetName } from "./src/update";

const SCRIPT = join(import.meta.dir, "install.sh");
const ASSET = assetName(process.platform, process.arch) ?? "fold-server-unsupported";

let dir: string;
let release: string;
let bin: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-server-install-"));
	release = join(dir, "release");
	bin = join(dir, "bin");
	mkdirSync(release);
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

function publish(binary: string, sum?: string) {
	writeFileSync(join(release, ASSET), binary);
	const hash = sum ?? createHash("sha256").update(binary).digest("hex");
	writeFileSync(join(release, "SHA256SUMS"), `${hash}  ${ASSET}\n`);
}

function install(...args: string[]) {
	return installWith({}, ...args);
}

function installWith(
	env: Record<string, string>,
	...args: string[]
) {
	return runInstaller({ env }, ...args);
}

function runInstaller(
	options: { env?: Record<string, string>; cwd?: string; includeInstallDir?: boolean },
	...args: string[]
) {
	const command = process.platform === "linux" ? "setsid" : "sh";
	const commandArgs = process.platform === "linux" ? ["-w", "sh", SCRIPT, ...args] : [SCRIPT, ...args];
	const env: Record<string, string | undefined> = {
		...process.env,
		HOME: dir,
		XDG_CONFIG_HOME: join(dir, "config"),
		FOLD_SERVER_BASE_URL: `file://${release}`,
		...(options.includeInstallDir === false ? {} : { FOLD_SERVER_INSTALL_DIR: bin }),
		...options.env,
	};
	return spawnSync(command, commandArgs, {
		encoding: "utf8",
		cwd: options.cwd,
		env,
	});
}

test("downloads, verifies and installs the binary", () => {
	publish("#!/bin/sh\necho 0.2.5\n");
	const result = install();
	expect(result.status).toBe(0);
	expect(result.stdout).toContain("Installed fold-server 0.2.5");
	expect(readFileSync(join(bin, "fold-server"), "utf8")).toContain("echo 0.2.5");
	expect(existsSync(join(dir, "config", "systemd"))).toBe(false);
});

test("running it again updates in place", () => {
	publish("#!/bin/sh\necho 0.2.5\n");
	expect(install().status).toBe(0);
	publish("#!/bin/sh\necho 0.2.6\n");
	const result = install();
	expect(result.stdout).toContain("Installed fold-server 0.2.6");
});

test("refuses a corrupt download and leaves the old binary", () => {
	publish("#!/bin/sh\necho 0.2.5\n");
	expect(install().status).toBe(0);
	publish("#!/bin/sh\necho 0.2.6\n", "0".repeat(64));
	const result = install();
	expect(result.status).not.toBe(0);
	expect(result.stderr).toContain("checksum mismatch");
	expect(readFileSync(join(bin, "fold-server"), "utf8")).toContain("echo 0.2.5");
});

test("rejects unknown options", () => {
	const result = install("--nope");
	expect(result.status).not.toBe(0);
	expect(result.stderr).toContain("unknown option");
});

test("--service writes a restarting user unit and enables it", () => {
	if (process.platform !== "linux") return;
	publish("#!/bin/sh\necho 0.2.5\n");
	const fakes = join(dir, "fakes");
	mkdirSync(fakes);
	const calls = join(dir, "calls.txt");
	writeFileSync(join(fakes, "loginctl"), `#!/bin/sh\necho "loginctl $*" >> "${calls}"\n`, { mode: 0o755 });
	writeFileSync(join(fakes, "systemctl"), `#!/bin/sh\necho "systemctl $*" >> "${calls}"\ncase "$*" in *is-active*) exit 1 ;; esac\nexit 0\n`, { mode: 0o755 });
	const result = installWith(
		{ PATH: `${fakes}:${process.env.PATH}`, FOLD_SERVER_ARGS: "--cpu --public-url https://imac.example.ts.net" },
		"--service",
	);
	expect(result.status).toBe(0);
	const unit = readFileSync(join(dir, "config", "systemd", "user", "fold-server.service"), "utf8");
	expect(unit).toContain(`ExecStart="${bin}/fold-server" start --cpu --public-url https://imac.example.ts.net`);
	expect(unit).toContain("Restart=on-failure");
	const log = readFileSync(calls, "utf8");
	expect(log).toContain("systemctl --user daemon-reload");
	expect(log).toContain("systemctl --user enable --now fold-server.service");

	const again = installWith({ PATH: `${fakes}:${process.env.PATH}` }, "--service");
	expect(again.stdout).toContain("Keeping your existing");
	expect(readFileSync(calls, "utf8")).toContain("systemctl --user restart fold-server.service");
});

test("resolves a relative install dir to an absolute path and cleans up staging files", () => {
	publish("#!/bin/sh\necho 0.2.5\n");
	const result = runInstaller({ cwd: dir, includeInstallDir: false }, "--dir", "nested/bin");
	expect(result.status).toBe(0);
	const expectedDir = join(dir, "nested", "bin");
	expect(result.stdout).toContain(`Installed fold-server 0.2.5 to ${expectedDir}/fold-server`);
	expect(readdirSync(expectedDir)).toEqual(["fold-server"]);
});

test("skips interactive engine prompts without a terminal and with --no-engines", () => {
	const logFile = join(dir, "invocations.txt");
	publish(`#!/bin/sh\nif [ "$1" = "--version" ]; then echo 0.2.5; exit 0; fi\necho "$*" >> "${logFile}"\n`);

	const result = install();
	expect(result.status).toBe(0);
	expect(existsSync(logFile)).toBe(false);
	expect(result.stdout).toContain("No terminal to ask on");

	expect(install("--no-engines").status).toBe(0);
	expect(existsSync(logFile)).toBe(false);
});
