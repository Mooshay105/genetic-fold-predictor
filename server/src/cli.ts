#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { parseArgs } from "node:util";
import { parseBoltzYaml, parseFasta } from "../../utils/bio-formats";
import { workDisabled } from "../../utils/features";
import { type Job, jobResidues, msaHost, serverLink } from "../../utils/fold-server-api";
import { AF3_WARNING, LOCAL_ENGINES, LocalEngine, isLocalEngine } from "../../utils/models";
import { readServerName } from "../../utils/org-servers";
import { ScreeningPolicy, screenJob, screeningMode, screeningSequences } from "../../utils/biosecurity";
import { commecProvider } from "./commec";
import { ScreeningWorker } from "./screening-worker";
import { buildResultBundle } from "../../utils/zip";
import { canLimitMemory, parseMemoryLimit } from "./boltz";
import { configuredMsaUrl, dataDir, loadConfig, newToken, saveConfig } from "./config";
import {
	MANAGED_ENGINE_SPECS,
	alphafold3Guide,
	askOnTerminal,
	findManagedEngine,
	hasMemoryFor,
	installManagedEngines,
	managedEnginePackages,
	missingManagedEngines,
	promptForEngines,
	resolveEngineCommands,
} from "./engine-install";
import { EngineCommands, detectEngines, multiEngineRunner } from "./engines";
import { DEFAULT_ORIGINS, createHandler } from "./http";
import { LogBuffer, errorText } from "./log";
import { JobQueue } from "./queue";
import { MainService, mainService } from "./restart";
import { JobStore } from "./store";
import { HEARTBEAT_INTERVAL_MS, applyTelemetryFlags, sendHeartbeat, telemetryEnabled, withInstallId } from "./telemetry";
import { createStatsSampler } from "./system";
import { warmUpEngines, warmupTargets } from "./warmup";
import { UpdateStatus, toStatusJob } from "./status";
import {
	CHANNELS,
	Emergency,
	Release,
	UpdateCheck,
	channelOf,
	compareVersions,
	installRelease,
	isCompiledBinary,
	mostUrgent,
	newestRelease,
	parseChannel,
	pendingUpdate,
	toUpdateCheck,
} from "./update";
import { AuditLog } from "./audit";
import packageJson from "../package.json";

/** Version baked in by the release build, or the package version when run from source. */
const VERSION = process.env.FOLD_SERVER_VERSION || packageJson.version;

/** Exit code that tells systemd (with `Restart=on-failure`) to start the updated binary. */
const RESTART_EXIT_CODE = 75;

/** How often a running server looks for emergency releases: every 15 minutes. */
const EMERGENCY_CHECK_MS = 15 * 60 * 1000;

const HELP = `fold-server ${VERSION}
Runs local structure prediction engines (Boltz-2, Boltz-1, Chai-1, Protenix,
OpenFold3, ESMFold, AlphaFold3) for Protein Fold Predictor. Supports multi-GPU
workers, local MSA servers, ligands/affinity, constraints, templates, multi-user
tokens, and reproducible ZIP bundles.

Usage:
  fold-server start [options]       Start the server and print its link for your organization's settings
  fold-server link [options]        Print the link again
  fold-server jobs [options]        List jobs
  fold-server submit <file> [--name <name>] [--model <engine>]
                                    Queue a .yaml (Boltz-2) or .fasta/.fa file into the local server
  fold-server export <id> [out.zip] Export a completed job's full reproducibility ZIP bundle
  fold-server cancel <id>           Cancel a queued job in the local store
  fold-server retry <id>            Requeue a failed or cancelled job
  fold-server user add <name>       Create a per-user access token and print their link
  fold-server user list             List configured lab users
  fold-server user revoke <name>    Revoke a user's access token
  fold-server update [--channel stable|beta] [--no-engines] [--no-screener-install]
                                    Install the latest release on your channel; on a terminal it then asks which
                                    missing folding engines to install (nothing is installed without an answer)
  fold-server engines [install|list] [names...]
                                    List the folding engines, or install the named ones (boltz, chai1, protenix,
                                    openfold3, esmfold). Without names, asks on a terminal. AlphaFold3 is manual.
                                    When no system Python fits an engine, uv fetches one into the data directory
  fold-server engines alphafold3    Print how to set up AlphaFold3 by hand
  fold-server engines warmup [names...] [--cpu]
                                    Fold a tiny protein once with each installed engine (or the named ones), so each
                                    downloads its weights now instead of on the first real job
  fold-server token --rotate        Make a new admin token (old admin links stop working)
  fold-server name [<name>]         Show or set the server's display name; the printed link carries it so the
                                    site fills it in ("" clears it)

Options:
  --port <n>          Port for the API the site talks to (default 8765)
  --host <addr>       Address for the API (default 127.0.0.1; 0.0.0.0 for every interface)
  --no-emergency-updates
                      Do not install emergency releases automatically
  --no-telemetry      Stop the authenticated daily heartbeat (install id, version, channel, emergency updates
                      on/off); requires FOLD_SERVER_HEARTBEAT_API_KEY. FOLD_SERVER_TELEMETRY=0 also stops it
  --channel <name>    Update channel: stable or beta; remembered
  --public-url <url>  The https:// URL a tunnel gives the API, used in the printed link (remembered; "" forgets it)
  --dev               Allow browser requests from http://localhost:3000
  --retention-days <n>  Delete finished jobs after this many days (off by default)
  --origin <url>      Extra site origin allowed to call the server (repeatable)
  --data-dir <dir>    Where jobs and the token live (default ~/.local/share/fold-server)
  --boltz <cmd>       The boltz command for Boltz-2 and Boltz-1 (default "boltz")
  --chai <cmd>        The chai-lab command for Chai-1 (default "chai-lab")
  --protenix <cmd>    The protenix command for Protenix (default "protenix")
  --openfold3 <cmd>   The run_openfold command for OpenFold3 (default "run_openfold")
  --esmfold <cmd>     The command for ESMFold (default "esm-fold", then the installed esmfold-hf)
  --alphafold3 <cmd>  The alphafold3 command for local AlphaFold3 (default "alphafold3")
  --no-screener-install  Skip screener setup without changing screening policy
  --commec-databases <dir>  Screen jobs with the local IBBIS commec screener using these reference databases
  --commec <cmd>      The commec command (default "commec")
  --commec-threads <n>  Threads for commec screen (default: commec's own)
  --no-engines        Do not ask about installing folding engines during 'fold-server update'
  --python <path>     Python used for engine venvs (default: the newest python3.X each engine supports)
  --model <engine>    Engine for 'fold-server submit' (${LOCAL_ENGINES.join(", ")})
  --cpu               Run predictions on the CPU instead of a GPU (much slower)
  --gpus <list>       Comma-separated GPU IDs for parallel workers (e.g. "0,1,2,3"; sets CUDA_VISIBLE_DEVICES)
  --max-job-minutes <n>  Maximum runtime per attempt (default 120)
  --max-queued-per-owner <n>  Waiting jobs per owner (default 10)
  --max-queued <n>    Total waiting jobs (default 100)
  --workers <n>       Number of concurrent worker slots when --gpus is not given (default 1)
  --max-memory <size> Most RAM one Boltz job may use, as a percentage of RAM or a size like 6G
                      (default 75%; "off" for no limit). Memory over it goes to swap. Linux only
  --msa-server        Enable server MSA for supported engines (requires --msa-server-url)
  --msa-server-url <url>
                      Admin-selected HTTP(S) endpoint, ignored without --msa-server
  --msa-pairing-strategy <greedy|complete>
                      MSA pairing strategy for complexes (default: Boltz default)
  --name <name>       Job name for 'fold-server submit'
  -h, --help          Show this help
  -v, --version       Show the version

Biosecurity screening:
  All servers require screening. Without a provider, submissions, chain edits and retries
  are refused. Admins can review refusal metadata in Settings > Fold servers.
`;

/** Shape of the parts of `Bun.serve` this file uses, since the project has no Bun types. */
type BunServe = (options: {
	port: number;
	hostname: string;
	idleTimeout: number;
	fetch: (request: Request) => Promise<Response>;
}) => { port: number; stop: () => void };

/** The parts of the `Bun` global this file uses. */
type BunGlobal = { serve: BunServe; main: string };

function fail(message: string): never {
	console.error(`fold-server: ${message}`);
	process.exit(1);
}

function readPort(value: string, flag: string): number {
	const port = Number(value);
	if (!Number.isInteger(port) || port < 1 || port > 65535) fail(`${flag} must be a number from 1 to 65535`);
	return port;
}

function bracket(host: string): string {
	return host.includes(":") ? `[${host}]` : host;
}

const { values, positionals } = (() => {
	try {
		return parseArgs({
			allowPositionals: true,
			options: {
				port: { type: "string", default: "8765" },
				host: { type: "string", default: "127.0.0.1" },
				"ui-port": { type: "string" },
				"ui-host": { type: "string" },
				"no-ui": { type: "boolean", default: false },
				"no-emergency-updates": { type: "boolean", default: false },
				"no-telemetry": { type: "boolean", default: false },
				telemetry: { type: "boolean", default: false },
				"public-url": { type: "string" },
				origin: { type: "string", multiple: true, default: [] },
				"data-dir": { type: "string" },
				boltz: { type: "string" },
				chai: { type: "string" },
				protenix: { type: "string" },
				openfold3: { type: "string" },
				esmfold: { type: "string" },
				alphafold3: { type: "string" },
				"no-screener-install": { type: "boolean", default: false },
				"commec-databases": { type: "string" },
				commec: { type: "string" },
				"commec-threads": { type: "string" },
				"no-engines": { type: "boolean", default: false },
				python: { type: "string" },
				model: { type: "string" },
				cpu: { type: "boolean", default: false },
				gpus: { type: "string" },
				workers: { type: "string" },
				"max-job-minutes": { type: "string" },
				"retention-days": { type: "string" },
				dev: { type: "boolean" },
				"max-queued-per-owner": { type: "string" },
				"max-queued": { type: "string" },
				"msa-server": { type: "boolean", default: false },
				"msa-server-url": { type: "string" },
				"msa-pairing-strategy": { type: "string" },
				"max-memory": { type: "string", default: "75%" },
				name: { type: "string" },
				rotate: { type: "boolean", default: false },
				channel: { type: "string" },
				help: { type: "boolean", short: "h", default: false },
				version: { type: "boolean", short: "v", default: false },
			},
		});
	} catch (error) {
		fail(errorText(error));
	}
})();

const bun = (globalThis as unknown as { Bun?: BunGlobal }).Bun;
const command = positionals[0] ?? "help";
const dir = dataDir(values["data-dir"]);
const port = readPort(values.port, "--port");
const emergencyUpdates = !values["no-emergency-updates"];
const publicUrlFlag = values["public-url"]?.replace(/\/+$/, "");
const channelFlag = values.channel === undefined ? undefined : (parseChannel(values.channel) ?? fail(`--channel must be ${CHANNELS.join(" or ")}`));
const pairingFlag = values["msa-pairing-strategy"];
if (pairingFlag !== undefined && pairingFlag !== "greedy" && pairingFlag !== "complete") {
	fail("--msa-pairing-strategy must be greedy or complete");
}

function limit(flag: "retention-days" | "max-job-minutes" | "max-queued-per-owner" | "max-queued" | "commec-threads", max: number) {
	const raw = values[flag];
	if (raw === undefined) return undefined;
	const value = Number(raw);
	if (!Number.isSafeInteger(value) || value < 1 || value > max) fail("--" + flag + " must be an integer from 1 to " + max);
	return value;
}

const screeningPolicy: ScreeningPolicy = values["commec-databases"]
	? {
			provider: commecProvider({
				command: values.commec || "commec",
				databases: values["commec-databases"],
				workDir: join(dir, "screening"),
				threads: limit("commec-threads", 256),
			}),
			background: true,
			timeoutMs: 30 * 60_000,
		}
	: {};

function openAuditLog(retentionDays?: number): AuditLog {
	return new AuditLog(dir, {
		enabled: loadConfig(dir).auditLog !== false,
		...(retentionDays ? { retentionDays } : {}),
		onToggle: (enabled) => {
			const current = loadConfig(dir);
			if (enabled) delete current.auditLog;
			else current.auditLog = false;
			saveConfig(dir, current);
		},
	});
}

async function screenOrFail(chains: Job["chains"], jobId?: string): Promise<NonNullable<Job["screening"]>> {
	const decision = await screenJob({ kind: "fold", sequences: screeningSequences(chains) }, screeningPolicy);
	if (!decision.allowed) {
		try {
			openAuditLog().record({
				at: new Date().toISOString(),
				kind: "fold",
				outcome: decision.unavailable ? "unavailable" : "refused",
				provider: decision.provider,
				requester: "cli",
				scope: "local",
				jobId,
			});
		} catch {}
		fail(decision.reason);
	}
	return {
		provider: decision.provider,
		...(decision.reference ? { reference: decision.reference } : {}),
		...(decision.note ? { note: decision.note } : {}),
		at: new Date().toISOString(),
	};
}

const queueLimits = { retentionDays: limit("retention-days", 36500), maxQueued: limit("max-queued", 1_000_000), maxQueuedPerOwner: limit("max-queued-per-owner", 1_000_000) };
const maxJobMinutes = limit("max-job-minutes", 35_791);

function checkAdmission(store: JobStore, job?: Job) {
	if (workDisabled()) fail("New work is disabled.");
	const problem = store.queueProblem(job?.owner, job?.ownerScope);
	if (problem) fail(problem);
}

function apiBase(publicUrl: string | undefined): string {
	if (publicUrl) return publicUrl;
	const shown = values.host === "0.0.0.0" || values.host === "::" ? "localhost" : values.host;
	return `http://${bracket(shown)}:${port}`;
}

function printLink(
	token: string,
	publicUrl: string | undefined,
	label = "Add this link to your organization in Protein Fold Predictor (Settings, Fold servers), or paste it into My server:",
	name?: string,
) {
	console.log(`\n${label}\n\n  ${serverLink(apiBase(publicUrl), token, name)}\n`);
	if (!publicUrl) {
		console.log("Using the site from another device? Put this server behind an https:// tunnel");
		console.log("(for example Tailscale or a Cloudflare tunnel) and pass --public-url.\n");
	}
}

function resolveWorkers(): { workers: (string | undefined)[]; gpus: string[] } {
	if (values.gpus) {
		const gpus = values.gpus
			.split(",")
			.map((s) => s.trim())
			.filter(Boolean);
		if (gpus.length === 0) fail("--gpus must be a comma-separated list of GPU IDs such as 0,1");
		return { workers: gpus, gpus };
	}
	if (values.workers) {
		const count = Number(values.workers);
		if (!Number.isInteger(count) || count < 1 || count > 64) fail("--workers must be an integer from 1 to 64");
		return { workers: Array.from({ length: count }, () => undefined), gpus: [] };
	}
	return { workers: [undefined], gpus: [] };
}

function explicitEngineOverrides(): Partial<EngineCommands> {
	return {
		...(values.boltz ? { boltz: values.boltz } : {}),
		...(values.chai ? { chai1: values.chai } : {}),
		...(values.protenix ? { protenix: values.protenix } : {}),
		...(values.openfold3 ? { openfold3: values.openfold3 } : {}),
		...(values.esmfold ? { esmfold: values.esmfold } : {}),
		...(values.alphafold3 ? { alphafold3: values.alphafold3 } : {}),
	};
}

async function installEnginesCommand() {
	const names = positionals.slice(2);
	const unknown = names.filter((name) => !findManagedEngine(name));
	if (unknown.length > 0) fail(`cannot install ${unknown.join(", ")} here; installable engines: ${MANAGED_ENGINE_SPECS.map((spec) => spec.key).join(", ")} (AlphaFold3 is set up by hand: see 'fold-server engines alphafold3')`);
	for (const spec of names.map(findManagedEngine)) {
		if (spec && !hasMemoryFor(spec)) console.log(`Warning: this machine has less RAM than ${spec.label} needs, so its jobs may run out of memory.`);
	}
	let only = names;
	if (names.length === 0) {
		const missing = missingManagedEngines(dir);
		if (missing.length === 0) {
			console.log("All installable folding engines are already installed.");
			return;
		}
		if (!process.stdin.isTTY) {
			console.log(`Not installed: ${missing.map((spec) => spec.key).join(", ")}. Run 'fold-server engines install <names>' to install some.`);
			return;
		}
		only = (await promptForEngines(missing, askOnTerminal, (line) => console.log(line))).map((spec) => spec.key);
		if (only.length === 0) {
			console.log("Nothing installed.");
			return;
		}
	}
	const report = await installManagedEngines(dir, { only, python: values.python, log: (line) => console.log(line) });
	if (report.installed.length > 0) console.log(`Installed: ${report.installed.join(", ")}`);
	if (report.skipped.length > 0) console.log(`Already installed: ${report.skipped.join(", ")}`);
	if (report.failed.length > 0) {
		console.log(`Could not install: ${report.failed.map((f) => `${f.key} (${f.error})`).join("; ")}`);
		process.exitCode = 1;
	}
	if (report.installed.length > 0) console.log("Restart fold-server so it picks up the new engines.");
}

function printAlphaFold3Guide() {
	if (!process.stdout.isTTY || process.env.FOLD_SERVER_SKIP_AF3_NOTE === "1") return;
	const found = detectEngines(resolveEngineCommands(dir, explicitEngineOverrides())).status.alphafold3.found;
	const lines = alphafold3Guide(process.platform, found);
	if (lines.length > 0) console.log(["", ...lines].join("\n"));
}

async function runEnginesCommand() {
	const sub = positionals[1] ?? "list";
	if (sub === "alphafold3") {
		const found = detectEngines(resolveEngineCommands(dir, explicitEngineOverrides())).status.alphafold3.found;
		const lines = alphafold3Guide(process.platform, found);
		console.log(lines.length > 0 ? lines.join("\n") : "AlphaFold3 is already set up.");
		return;
	}
	if (sub === "install") {
		await installEnginesCommand();
		printAlphaFold3Guide();
		return;
	}
	if (sub === "list") {
		const commands = resolveEngineCommands(dir, explicitEngineOverrides());
		const detected = detectEngines(commands);
		for (const engine of LOCAL_ENGINES) {
			const item = detected.status[engine];
			console.log(`${engine.padEnd(11)} ${item.found ? "installed" : "missing  "}  ${item.command}`);
		}
		return;
	}
	if (sub === "warmup") {
		const names = positionals.slice(2);
		const unknown = names.filter((name) => warmupTargets([name]).length === 0);
		if (unknown.length > 0) fail(`cannot warm up ${unknown.join(", ")}; engines: boltz, boltz1, boltz2, chai1, protenix, openfold3, esmfold`);
		const commands = resolveEngineCommands(dir, explicitEngineOverrides());
		const detected = detectEngines(commands);
		const wanted = warmupTargets(names.length > 0 ? names : MANAGED_ENGINE_SPECS.map((spec) => spec.key));
		const missing = wanted.filter((engine) => !detected.status[engine].found);
		if (names.length > 0 && missing.length > 0) console.log(`Not installed, so not warmed up: ${missing.join(", ")}`);
		const engines = wanted.filter((engine) => detected.status[engine].found);
		if (engines.length === 0) {
			console.log("No installed engines to warm up.");
			return;
		}
		const runner = multiEngineRunner({
			commands,
			accelerator: values.cpu ? "cpu" : "gpu",
			msaServer: false,
			workDir: join(dir, "work"),
			onOutput: (_id, chunk) => process.stdout.write(chunk),
		});
		const controller = new AbortController();
		process.once("SIGINT", () => {
			console.log("\nStopping the warm-up. Press Ctrl-C again to quit at once.");
			controller.abort();
		});
		const report = await warmUpEngines(engines, runner, (line) => console.log(line), controller.signal);
		if (report.ready.length > 0) console.log(`Ready: ${report.ready.join(", ")}`);
		if (report.failed.length > 0) {
			console.log(`Not ready: ${report.failed.map((f) => `${f.engine} (${f.error})`).join("; ")}`);
			process.exitCode = 1;
		}
		return;
	}
	fail("usage: fold-server engines <install [names...]|warmup [names...]|alphafold3|list>");
}

async function offerEngines() {
	if (values["no-engines"]) return;
	const missing = missingManagedEngines(dir);
	if (missing.length === 0) return;
	if (!process.stdin.isTTY) {
		console.log(`Folding engines not installed: ${missing.map((spec) => spec.key).join(", ")}. Run 'fold-server engines install' to choose some.`);
		return;
	}
	const chosen = await promptForEngines(missing, askOnTerminal, (line) => console.log(line));
	if (chosen.length > 0) {
		const report = await installManagedEngines(dir, { only: chosen.map((spec) => spec.key), python: values.python, log: (line) => console.log(line) });
		if (report.failed.length > 0) console.log(`Could not install: ${report.failed.map((f) => `${f.key} (${f.error})`).join("; ")}`);
	}
	printAlphaFold3Guide();
}

async function runUpdate() {
	if (values["no-screener-install"]) console.log("Skipping screener setup. Screening policy is unchanged.");
	else console.log("No verified screener release is configured. This update cannot install a screening provider.");
	if (!isCompiledBinary(bun?.main)) fail("updates only work for the installed binary; use git pull when running from source");
	const config = loadConfig(dir);
	const channel = channelFlag ?? config.channel ?? channelOf(VERSION);
	const switching = channel !== channelOf(VERSION);
	const release = switching ? await newestRelease(channel) : (await pendingUpdate(VERSION, channel)).release;
	if (channelFlag && channelFlag !== config.channel) saveConfig(dir, { ...config, channel: channelFlag });
	if (!release || release.version === VERSION) {
		console.log(release || !switching ? `fold-server ${VERSION} is up to date on the ${channel} channel.` : `The ${channel} channel has no releases yet.`);
		await offerEngines();
		return;
	}
	if (compareVersions(release.version, VERSION) < 0) console.log(`Going back to ${release.version}, which is older than ${VERSION}, the newest release on the ${channel} channel.`);
	console.log(`Installing fold-server ${release.version} (${channel}) over ${process.execPath}...`);
	if (release.notice) console.log(`\n${release.notice}\n`);
	await installRelease(release, process.execPath);
	await offerEngines();
	console.log(`Installed ${release.version}. Restart the server to use it (systemctl --user restart fold-server if it runs as a service).`);
}

function runUserCommand() {
	const sub = positionals[1];
	const config = loadConfig(dir);
	const users = { ...(config.users ?? {}) };
	if (sub === "list") {
		const names = Object.keys(users).sort();
		if (names.length === 0) console.log("No per-user tokens configured.");
		for (const name of names) console.log(name);
		return;
	}
	if (sub === "add") {
		const username = (positionals[2] ?? "").trim();
		if (!/^[A-Za-z0-9._-]{1,40}$/.test(username)) {
			fail("usage: fold-server user add <username> (letters, numbers, ., _, -)");
		}
		const token = newToken();
		users[username] = token;
		saveConfig(dir, { ...config, users });
		printLink(token, publicUrlFlag ?? config.publicUrl, `Created link for user "${username}" (restart server to apply):`, config.name);
		return;
	}
	if (sub === "revoke") {
		const username = (positionals[2] ?? "").trim();
		if (!username || !(username in users)) fail(`no user named "${username}"`);
		delete users[username];
		saveConfig(dir, { ...config, users });
		console.log(`Revoked token for "${username}". Restart the server to apply.`);
		return;
	}
	fail("usage: fold-server user <add <name>|list|revoke <name>>");
}

async function runSubmit() {
	const file = positionals[1];
	if (!file) fail("usage: fold-server submit <file.yaml|file.fasta> [--name <name>] [--model <engine>]");
	const submitModel = values.model;
	if (submitModel === "alphafold3") fail(AF3_WARNING);
	if (submitModel !== undefined && !isLocalEngine(submitModel)) {
		fail(`--model must be one of ${LOCAL_ENGINES.join(", ")}`);
	}
	const model = submitModel as LocalEngine | undefined;
	const text = readFileSync(file, "utf8");
	const lower = file.toLowerCase();
	const defaultName = values.name || basename(file).replace(/\.(yaml|yml|fasta|fa|faa|fna)$/i, "");
	const store = new JobStore(dir, queueLimits);
	checkAdmission(store);
	if (lower.endsWith(".yaml") || lower.endsWith(".yml")) {
		const parsed = parseBoltzYaml(text);
		if (parsed.chains.length === 0) fail("no chains found in YAML file");
		const screening = await screenOrFail(parsed.chains);
		const job = store.create(defaultName.slice(0, 100), parsed.chains, {
			screening,
			...(model ? { model } : {}),
			constraints: parsed.constraints.length > 0 ? parsed.constraints : undefined,
		});
		console.log(`Queued ${job.id}  (${job.chains.length} chains)`);
		return;
	}
	const entries = parseFasta(text);
	if (entries.length === 0) fail("no sequences found in FASTA file");
	const chains = entries.map((e, i) => ({
		id: String.fromCharCode(65 + i),
		type: e.type,
		sequence: e.sequence,
	}));
	const screening = await screenOrFail(chains);
	const job = store.create(defaultName.slice(0, 100), chains, { ...(model ? { model } : {}), screening });
	console.log(`Queued ${job.id}  (${job.chains.length} chains, ${jobResidues(job)} residues)`);
}

function runExport() {
	const id = positionals[1];
	if (!id) fail("usage: fold-server export <job-id> [out.zip]");
	const store = new JobStore(dir, { readOnly: true });
	const job = store.get(id);
	if (!job) fail(`job "${id}" not found`);
	if (job.status !== "done") fail(`job "${id}" is ${job.status}, not done`);
	const bundle = store.readBundle(id);
	if (!bundle) fail(`result for job "${id}" is missing`);
	const models =
		bundle.models && bundle.models.length > 0
			? bundle.models
			: [{ index: 0, text: bundle.text, format: bundle.format, confidence: bundle.confidence }];
	const zip = buildResultBundle({ name: job.name, models, yaml: bundle.yaml, provenance: bundle.provenance });
	const outPath = positionals[2] || `${job.name.replace(/[\\/:*?"<>|\s]+/g, "_") || job.id}.zip`;
	writeFileSync(outPath, zip);
	console.log(`Exported job ${job.id} (${zip.length} bytes, ${models.length} model${models.length === 1 ? "" : "s"})`);
}

async function start() {
	const msaServerUrl = configuredMsaUrl(values["msa-server"], values["msa-server-url"]);
	const msaMode = msaServerUrl ? "local" : "none";
	if (!bun) fail("run fold-server with Bun (https://bun.sh)");
	const log = new LogBuffer();
	const config = loadConfig(dir);
	if (publicUrlFlag !== undefined && publicUrlFlag !== (config.publicUrl ?? "")) {
		if (publicUrlFlag) config.publicUrl = publicUrlFlag;
		else delete config.publicUrl;
		saveConfig(dir, config);
	}
	const { token, users } = config;
	if (channelFlag && channelFlag !== config.channel) {
		config.channel = channelFlag;
		saveConfig(dir, config);
	}
	const channel = config.channel ?? channelOf(VERSION);
	const telemetryChange = applyTelemetryFlags(config, values["no-telemetry"], values.telemetry);
	if (telemetryChange) {
		if (telemetryChange.telemetry === false) config.telemetry = false;
		else delete config.telemetry;
		saveConfig(dir, config);
	}
	const heartbeatKey = process.env.FOLD_SERVER_HEARTBEAT_API_KEY?.trim();
	delete process.env.FOLD_SERVER_HEARTBEAT_API_KEY;
	const telemetry = heartbeatKey && telemetryEnabled(config, process.env.FOLD_SERVER_TELEMETRY);
	if (telemetry) {
		const withId = withInstallId(config);
		if (withId?.installId) {
			config.installId = withId.installId;
			saveConfig(dir, config);
		}
	}
	const publicUrl = publicUrlFlag === undefined ? config.publicUrl : publicUrlFlag || undefined;
	const overrides = explicitEngineOverrides();
	const engineCommands = resolveEngineCommands(dir, overrides);
	for (const [key, command] of Object.entries(overrides) as [keyof EngineCommands, string][]) {
		if (engineCommands[key] !== command) log.info(`Warning: the ${key} command "${command}" from the command line does not run; using ${engineCommands[key]} instead.`);
	}
	const detected = detectEngines(engineCommands);
	const boltzFound = detected.status.boltz2.found;
	if (detected.available.length === 0) {
		log.info(`Warning: no folding engines were found (checked ${Object.values(engineCommands).join(", ")}). Install Boltz with "pip install boltz==2.2.1 torch==2.6.0" or another supported engine.`);
	} else {
		log.info(`Available engines: ${detected.available.join(", ")}`);
	}

	const { workers, gpus } = resolveWorkers();

	const requestedLimit = (() => {
		try {
			return parseMemoryLimit(values["max-memory"]);
		} catch (error) {
			fail(errorText(error));
		}
	})();
	const memoryLimit = requestedLimit && canLimitMemory() ? requestedLimit : undefined;
	if (requestedLimit && !memoryLimit && process.platform === "linux") {
		log.info(`Warning: could not start a systemd user scope, so jobs run without the ${requestedLimit} memory limit. A job that uses too much RAM can get fold-server killed.`);
	} else if (memoryLimit) {
		log.info(`Each job may use up to ${memoryLimit} of RAM; memory over that goes to swap, so a big job slows down instead of stopping.`);
	}

	const store = new JobStore(dir, queueLimits);
	const audit = openAuditLog(store.retentionDays);
	const screener = new ScreeningWorker(store, screeningPolicy, { audit, onCleared: () => queue.wake() });
	const purge = () => {
		try {
			const count = store.purgeExpired();
			if (count) log.info(`Removed ${count} expired ${count === 1 ? "job" : "jobs"}.`);
			audit.purgeExpired();
		} catch {
			log.info("Retention cleanup failed. Check data directory access and available disk space.");
		}
	};
	purge();
	const retentionTimer = setInterval(purge, 3_600_000);
	retentionTimer.unref();
	const runner = multiEngineRunner({
		commands: engineCommands,
		accelerator: values.cpu ? "cpu" : "gpu",
		msaServer: Boolean(msaServerUrl),
		msaServerUrl,
		msaPairingStrategy: pairingFlag as "greedy" | "complete" | undefined,
		memoryLimit,
		workDir: join(dir, "work"),
	});
	const queue = new JobQueue(store, runner, (message) => log.info(message), {
		workers,
		defaultMsaServer: Boolean(msaServerUrl),
		maxJobMinutes,
		serverVersion: VERSION,
		enginePackages: managedEnginePackages(dir, engineCommands),
		requiredProvider: screeningPolicy.provider?.name,
	});
	const origins = [...DEFAULT_ORIGINS, ...values.origin.map((origin) => origin.replace(/\/+$/, ""))];
	if (values["ui-port"] !== undefined || values["ui-host"] !== undefined || values["no-ui"]) {
		log.info("The status page has moved to Settings > Fold servers on Protein Fold Predictor, so --ui-port, --ui-host and --no-ui do nothing now.");
	}

	let stopping = false;
	let api: { port: number; stop: () => void } | null = null;
	let emergencyTimer: ReturnType<typeof setInterval> | null = null;
	let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

	async function stop() {
		stopping = true;
		screener.close();
		clearInterval(retentionTimer);
		if (emergencyTimer) clearInterval(emergencyTimer);
		if (heartbeatTimer) clearInterval(heartbeatTimer);
		api?.stop();
		await queue.close();
	}

	async function restart(service: MainService | null) {
		log.info("Restarting into the new version.");
		await stop();
		if (service) process.exit(RESTART_EXIT_CODE);
		const child = spawn(process.execPath, process.argv.slice(2), { detached: true, stdio: "inherit" });
		child.unref();
		process.exit(0);
	}

	const canUpdate = isCompiledBinary(bun.main);
	let update: UpdateStatus | null = null;
	let updateCheck: Promise<void> | null = null;
	const updating = () => update !== null && ["installing", "waiting", "restarting"].includes(update.phase);
	async function stopRunningJob() {
		const id = queue.runningId();
		if (id) log.info(`Stopping job ${id} for the level 1 emergency update; it goes back in the queue and runs again after the restart.`);
		await queue.close();
	}

	async function install(release: Release, emergency: Emergency) {
		log.info(emergency ? `Level ${emergency} emergency update to fold-server ${release.version}...` : `Updating to fold-server ${release.version}...`);
		try {
			const version = await installRelease(release, process.execPath);
			log.info(`Installed fold-server ${version}.`);
			const urgency = mostUrgent([emergency, update?.emergency ?? 0]);
			const service = mainService();
			if (service && !service.restarts) {
				const command = `${service.user ? "systemctl --user" : "sudo systemctl"} restart ${service.unit}`;
				log.info(`${service.unit} has no Restart=on-failure, so fold-server cannot restart itself. Run "${command}" to use ${version}.`);
				update = { phase: "manual", version, command, emergency: urgency };
				if (urgency === 1) {
					log.info(`Shutting down so the old version stops serving; run "${command}" to start ${version}.`);
					await stop();
					process.exit(0);
				}
				return;
			}
			if (urgency === 1) await stopRunningJob();
			const waitingFor = queue.runningId();
			update = { phase: waitingFor ? "waiting" : "restarting", version, emergency: urgency };
			if (waitingFor) log.info(`Restarting into ${version} once "${waitingFor}" finishes; queued jobs wait until then.`);
			await queue.finishCurrent();
			update = { phase: "restarting", version, emergency: update?.emergency ?? urgency };
			setTimeout(() => void restart(service), 500);
		} catch (error) {
			const message = errorText(error);
			log.info(`Update failed: ${message}`);
			update = { phase: "failed", version: release.version, error: message, emergency };
		}
	}

	let announced = false;
	let lastCheckError = "";
	let available: UpdateCheck | null = null;

	async function check() {
		const pending = await pendingUpdate(VERSION, channel);
		available = toUpdateCheck(VERSION, channel, pending);
		return pending;
	}

	async function checkForEmergency() {
		if (!canUpdate || stopping) return;
		const { release, emergency } = await check();
		lastCheckError = "";
		if (!release) return;
		if (!emergency || !emergencyUpdates) {
			if (!announced) log.info(`fold-server ${release.version} is available. Update from Settings > Fold servers on the site or run "fold-server update".`);
			announced = true;
			return;
		}
		if (update && updating()) {
			if (emergency === 1 && update.emergency !== 1) {
				log.info(`A level 1 emergency update is out, so the update to ${update.version} no longer waits for the running job.`);
				update = { ...update, emergency: 1 };
				if (update.phase === "waiting") await stopRunningJob();
			}
			return;
		}
		if (update?.phase === "manual" && update.version === release.version) return;
		update = { phase: "installing", version: release.version, emergency };
		await install(release, emergency);
	}

	function watchForEmergencies() {
		if (updateCheck) return;
		updateCheck = checkForEmergency()
			.catch((error: unknown) => {
				const message = errorText(error);
				if (message !== lastCheckError) log.info(`Could not check for emergency updates: ${message}`);
				lastCheckError = message;
			})
			.finally(() => {
				updateCheck = null;
			});
	}

	const startedAt = new Date().toISOString();
	const systemStats = createStatsSampler();
	const handler = createHandler({
		store,
		queue,
		token,
		users,
		origins,
		dev: values.dev,
		screening: screeningPolicy,
		audit,
		screener,
		version: VERSION,
		msaMode,
		msaHost: msaHost(msaServerUrl),
		gpus,
		engines: detected.available,
		admin: {
			status: () => ({
				version: VERSION,
				startedAt,
				dataDir: dir,
				apiAddress: `${bracket(values.host)}:${api?.port ?? port}`,
				boltz: {
					command: engineCommands.boltz,
					found: boltzFound,
					accelerator: values.cpu ? "cpu" : "gpu",
					msaServer: Boolean(msaServerUrl),
					msaMode,
					workers: workers.length,
					gpus,
					memoryLimit: memoryLimit ?? null,
				},
				engines: detected.status,
				system: systemStats(),
				jobs: store.list().map(toStatusJob),
				log: log.recent(),
				canUpdate,
				channel,
				available,
				emergencyUpdates: canUpdate && emergencyUpdates,
				update: update?.phase === "waiting" ? { ...update, waitingFor: queue.runningId() } : update,
			}),
			checkUpdate: async () => {
				await check();
				return available ?? toUpdateCheck(VERSION, channel, { release: null, emergency: 0, newer: [] });
			},
			update: async () => {
				if (!canUpdate) throw new Error("Updates only work for the installed binary.");
				if (updating()) throw new Error("An update is already running.");
				const { release } = await check();
				if (!release) throw new Error(`fold-server ${VERSION} is already up to date.`);
				update = { phase: "installing", version: release.version, emergency: 0 };
				void install(release, 0);
				return { version: release.version };
			},
		},
	});

	const server = bun.serve({ port, hostname: values.host, idleTimeout: 60, fetch: handler });
	api = server;
	log.info(
		`fold-server ${VERSION} API listening on ${bracket(values.host)}:${server.port} (${workers.length} worker${workers.length === 1 ? "" : "s"}, MSA: ${msaMode}), data in ${dir}`,
	);
	if (process.stdout.isTTY) printLink(token, publicUrl, undefined, config.name);
	if (screeningMode(screeningPolicy) === "required") log.info("Biosecurity screening is required. This server cannot accept jobs until a provider is configured.");
	else log.info(`Biosecurity screening: ${screeningPolicy.provider?.name}${screeningPolicy.background ? " (in the background)" : ""}.`);
	screener.wake();

	queue.wake();

	if (canUpdate) {
		log.info(`Following the ${channel} update channel.`);
		if (!emergencyUpdates) log.info("Emergency updates are off (--no-emergency-updates).");
		watchForEmergencies();
		emergencyTimer = setInterval(watchForEmergencies, EMERGENCY_CHECK_MS);
	}

	if (telemetry && heartbeatKey && config.installId) {
		const installId = config.installId;
		const beat = () => void sendHeartbeat({ installId, version: VERSION, channel, emergencyUpdates: canUpdate && emergencyUpdates }, heartbeatKey);
		log.info("Sending an authenticated daily heartbeat (install id, version, channel, emergency updates on/off). Turn it off with --no-telemetry.");
		beat();
		heartbeatTimer = setInterval(beat, HEARTBEAT_INTERVAL_MS);
	} else {
		log.info("The heartbeat is off.");
	}

	const shutdown = async () => {
		if (stopping) process.exit(1);
		log.info("Stopping; any running jobs go back in the queue.");
		await stop();
		process.exit(0);
	};
	process.on("SIGINT", shutdown);
	process.on("SIGTERM", shutdown);
}

if (values.version) {
	console.log(VERSION);
} else if (values.help || command === "help") {
	console.log(HELP);
} else if (command === "token") {
	if (!values.rotate) fail("use 'fold-server token --rotate' to make a new token, or 'fold-server link' to see the link");
	const config = loadConfig(dir, true);
	printLink(config.token, publicUrlFlag ?? config.publicUrl, undefined, config.name);
} else if (command === "link") {
	const config = loadConfig(dir);
	printLink(config.token, publicUrlFlag ?? config.publicUrl, undefined, config.name);
} else if (command === "name") {
	const config = loadConfig(dir);
	if (positionals.length < 2) {
		console.log(config.name ?? "");
	} else {
		const given = positionals.slice(1).join(" ");
		if (given.trim() === "") {
			delete config.name;
			saveConfig(dir, config);
			console.log("Cleared the server name.");
		} else {
			const name = readServerName(given);
			if (!name) fail("the name must be 1 to 60 characters");
			saveConfig(dir, { ...config, name });
			console.log(`Named this server "${name}". Links it prints now carry the name.`);
		}
	}
} else if (command === "user") {
	runUserCommand();
} else if (command === "submit") {
	runSubmit().catch((error) => fail(errorText(error)));
} else if (command === "export") {
	runExport();
} else if (command === "cancel") {
	const id = positionals[1];
	if (!id) fail("usage: fold-server cancel <job-id>");
	const store = new JobStore(dir, queueLimits);
	const job = store.get(id);
	if (!job) fail(`job "${id}" not found`);
	if (job.status === "done") fail(`job "${id}" is already done`);
	store.update(id, { status: "cancelled", finishedAt: new Date().toISOString() });
	console.log(`Cancelled ${id}`);
} else if (command === "retry") {
	const id = positionals[1];
	if (!id) fail("usage: fold-server retry <job-id>");
	const store = new JobStore(dir, queueLimits);
	const job = store.get(id);
	if (!job) fail(`job "${id}" not found`);
	if (job.status === "done") fail(`job "${id}" is already done`);
	if (job.model === "alphafold3") fail(AF3_WARNING);
	if (job.status !== "queued") checkAdmission(store, job);
	screenOrFail(job.chains, id)
		.then((screening) => {
			store.update(id, { status: "queued", startedAt: undefined, finishedAt: undefined, error: undefined, screening });
			console.log(`Requeued ${id}`);
		})
		.catch((error) => fail(errorText(error)));
} else if (command === "jobs") {
	const jobs = new JobStore(dir, { readOnly: true }).list();
	if (jobs.length === 0) console.log("No jobs.");
	for (const job of jobs) {
		const residues = jobResidues(job);
		const where = job.position !== undefined ? ` (#${job.position + 1} in line)` : "";
		const metrics = job.summary?.ptm !== undefined ? `  pTM=${job.summary.ptm.toFixed(2)}` : "";
		console.log(`${job.id}  ${job.status.padEnd(9)}${where}  ${job.chains.length} chains, ${residues} residues${metrics}`);
	}
} else if (command === "engines") {
	runEnginesCommand().catch((error) => fail(errorText(error)));
} else if (command === "update") {
	runUpdate().catch((error) => fail(errorText(error)));
} else if (command === "start") {
	start().catch((error) => fail(errorText(error)));
} else {
	fail(`unknown command "${command}". Run 'fold-server help'.`);
}
