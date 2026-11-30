#!/usr/bin/env bun
import { spawn } from "node:child_process";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { serverLink } from "../../utils/fold-server-api";
import { boltzRunner, canLimitMemory, parseMemoryLimit } from "./boltz";
import { canRun, dataDir, loadConfig, saveConfig } from "./config";
import { DEFAULT_ORIGINS, MAX_BODY_BYTES, createHandler } from "./http";
import { LogBuffer, errorText } from "./log";
import { JobQueue } from "./queue";
import { JobStore } from "./store";
import { createStatsSampler } from "./system";
import { MainService, mainService } from "./restart";
import { UpdateStatus, createUiHandler, isLoopback, toUiJob } from "./ui";
import {
	CHANNELS,
	Channel,
	Emergency,
	Release,
	UpdateCheck,
	channelOf,
	compareVersions,
	installRelease,
	isCompiledBinary,
	mostUrgent,
	newestRelease,
	pendingUpdate,
	toUpdateCheck,
} from "./update";
import packageJson from "../package.json";

/** Version baked in by the release build, or the package version when run from source. */
const VERSION = process.env.FOLD_SERVER_VERSION || packageJson.version;

/** Exit code that tells systemd (with `Restart=on-failure`) to start the updated binary. */
const RESTART_EXIT_CODE = 75;

/** How often a running server looks for emergency releases: every 15 minutes. */
const EMERGENCY_CHECK_MS = 15 * 60 * 1000;

const HELP = `fold-server ${VERSION}
Runs Boltz-2 on this machine for Genetic Fold Predictor. Jobs too big for
NVIDIA's hosted API are queued here, and you can check and edit them on the site.

Usage:
  fold-server start [options]   Start the server and print the link to paste into the site
  fold-server link [options]    Print the link again
  fold-server jobs [options]    List jobs
  fold-server update [--channel stable|nightly]
                                Install the latest release on your channel (restart the server
                                afterwards); --channel switches channel and is remembered.
                                stable gets full releases, nightly also gets builds from main.
                                A running server installs emergency releases by itself
  fold-server token --rotate    Make a new token (old links stop working)

Options:
  --port <n>          Port for the API the site talks to (default 8765)
  --host <addr>       Address for the API (default 127.0.0.1; 0.0.0.0 for every interface)
  --ui-port <n>       Port for the status page (default 8766)
  --ui-host <addr>    Address for the status page (default 127.0.0.1; any other address needs the token)
  --no-ui             Do not serve the status page
  --no-emergency-updates
                      Do not install emergency releases automatically
  --channel <name>    Update channel: stable (full releases) or nightly (also builds from main);
                      remembered (default: the channel of the running version)
  --public-url <url>  The https:// URL a tunnel gives the API, used in the printed link (remembered; "" forgets it)
  --origin <url>      Extra site origin allowed to call the server (repeatable)
  --data-dir <dir>    Where jobs and the token live (default ~/.local/share/fold-server)
  --boltz <cmd>       The boltz command (default "boltz")
  --cpu               Run Boltz on the CPU instead of a GPU (much slower)
  --max-memory <size> Most RAM one Boltz job may use, as a percentage of RAM or a size like 6G
                      (default 75%; "off" for no limit). Memory over it goes to swap. Linux only
  --msa-server        Build MSAs with the public ColabFold server (sends sequences off this machine)
  -h, --help          Show this help
  -v, --version       Show the version
`;

/** Shape of the parts of `Bun.serve` this file uses, since the project has no Bun types. */
type BunServe = (options: {
	port: number;
	hostname: string;
	idleTimeout: number;
	maxRequestBodySize?: number;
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
				"ui-port": { type: "string", default: "8766" },
				"ui-host": { type: "string", default: "127.0.0.1" },
				"no-ui": { type: "boolean", default: false },
				"no-emergency-updates": { type: "boolean", default: false },
				"public-url": { type: "string" },
				origin: { type: "string", multiple: true, default: [] },
				"data-dir": { type: "string" },
				boltz: { type: "string", default: "boltz" },
				cpu: { type: "boolean", default: false },
				"msa-server": { type: "boolean", default: false },
				"max-memory": { type: "string", default: "75%" },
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
const uiPort = readPort(values["ui-port"], "--ui-port");
const emergencyUpdates = !values["no-emergency-updates"];
const publicUrlFlag = values["public-url"]?.replace(/\/+$/, "");
const channelFlag = values.channel as Channel | undefined;
if (channelFlag !== undefined && !CHANNELS.includes(channelFlag)) fail(`--channel must be ${CHANNELS.join(" or ")}`);

function shownHost(host: string): string {
	return host === "0.0.0.0" || host === "::" ? "localhost" : host;
}

function apiBase(publicUrl: string | undefined): string {
	return publicUrl || `http://${bracket(shownHost(values.host))}:${port}`;
}

function printLink(token: string, publicUrl: string | undefined) {
	console.log(`\nPaste this link into Genetic Fold Predictor (My server):\n\n  ${serverLink(apiBase(publicUrl), token)}\n`);
	if (!publicUrl) {
		console.log("Using the site from another device? Put this server behind an https:// tunnel");
		console.log("(for example Tailscale or a Cloudflare tunnel) and pass --public-url.\n");
	}
}

async function runUpdate() {
	if (!isCompiledBinary(bun?.main)) fail("updates only work for the installed binary; use git pull when running from source");
	const config = loadConfig(dir);
	const channel = channelFlag ?? config.channel ?? channelOf(VERSION);
	const switching = channel !== channelOf(VERSION);
	const release = switching ? await newestRelease(channel) : (await pendingUpdate(VERSION, channel)).release;
	if (channelFlag && channelFlag !== config.channel) saveConfig(dir, { ...config, channel: channelFlag });
	if (!release || release.version === VERSION) {
		console.log(release || !switching ? `fold-server ${VERSION} is up to date on the ${channel} channel.` : `The ${channel} channel has no releases yet.`);
		return;
	}
	if (compareVersions(release.version, VERSION) < 0) console.log(`Going back to ${release.version}, which is older than ${VERSION}, the newest release on the ${channel} channel.`);
	console.log(`Installing fold-server ${release.version} (${channel}) over ${process.execPath}...`);
	if (release.notice) console.log(`\n${release.notice}\n`);
	await installRelease(release, process.execPath);
	console.log(`Installed ${release.version}. Restart the server to use it (systemctl --user restart fold-server if it runs as a service).`);
}

async function start() {
	if (!bun) fail("run fold-server with Bun (https://bun.sh)");
	const log = new LogBuffer();
	const config = loadConfig(dir);
	const urlChanged = publicUrlFlag !== undefined && publicUrlFlag !== (config.publicUrl ?? "");
	const channelChanged = channelFlag !== undefined && channelFlag !== config.channel;
	if (urlChanged) {
		if (publicUrlFlag) config.publicUrl = publicUrlFlag;
		else delete config.publicUrl;
	}
	if (channelChanged) config.channel = channelFlag;
	if (urlChanged || channelChanged) saveConfig(dir, config);
	const { token, publicUrl } = config;
	const channel = config.channel ?? channelOf(VERSION);
	const boltzFound = canRun(values.boltz);
	if (!boltzFound) {
		log.info(`Warning: "${values.boltz}" was not found. Install Boltz with "pip install boltz" or pass --boltz. Jobs will fail until it is installed.`);
	}

	const requestedLimit = (() => {
		try {
			return parseMemoryLimit(values["max-memory"]);
		} catch (error) {
			fail(errorText(error));
		}
	})();
	const memoryLimit = requestedLimit && canLimitMemory() ? requestedLimit : undefined;
	if (requestedLimit && !memoryLimit && process.platform === "linux") {
		log.info(`Warning: could not start a systemd user scope, so Boltz runs without the ${requestedLimit} memory limit. A job that uses too much RAM can get fold-server killed.`);
	} else if (memoryLimit) {
		log.info(`Each Boltz job may use up to ${memoryLimit} of RAM; memory over that goes to swap, so a big job slows down instead of stopping.`);
	}

	const store = new JobStore(dir);
	const runner = boltzRunner({
		command: values.boltz,
		accelerator: values.cpu ? "cpu" : "gpu",
		msaServer: values["msa-server"],
		memoryLimit,
		workDir: join(dir, "work"),
		onOutput: (id, chunk) => log.output(`boltz ${id}`, chunk),
		onExit: (id) => log.end(`boltz ${id}`),
	});
	const queue = new JobQueue(store, runner, (message) => log.info(message));
	const origins = [...DEFAULT_ORIGINS, ...values.origin.map((origin) => origin.replace(/\/+$/, ""))];
	const handler = createHandler({ store, queue, token, origins, version: VERSION });

	const api = bun.serve({ port, hostname: values.host, idleTimeout: 60, maxRequestBodySize: MAX_BODY_BYTES, fetch: handler });
	log.info(`fold-server ${VERSION} API listening on ${bracket(values.host)}:${api.port}, data in ${dir}`);
	printLink(token, publicUrl);

	let stopping = false;
	let ui: { stop: () => void } | null = null;

	async function stop() {
		stopping = true;
		api.stop();
		ui?.stop();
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
	let updateStarting = false;
	const updating = () => update !== null && ["installing", "waiting", "restarting"].includes(update.phase);
	const runningName = () => {
		const id = queue.runningId();
		return id ? (store.get(id)?.name ?? id) : null;
	};

	async function stopRunningJob() {
		const name = runningName();
		if (name) log.info(`Stopping "${name}" for the level 1 emergency update; it goes back in the queue and runs again after the restart.`);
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
			const waitingFor = runningName();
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
		if (!canUpdate || stopping || updateStarting) return;
		updateStarting = true;
		let toInstall: { release: Release; emergency: Emergency } | null = null;
		try {
			const { release, emergency } = await check();
			lastCheckError = "";
			if (!release) return;
			if (!emergency || !emergencyUpdates) {
				if (!announced) log.info(`fold-server ${release.version} is available. Update from the status page or run "fold-server update".`);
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
			toInstall = { release, emergency };
		} finally {
			updateStarting = false;
		}
		await install(toInstall.release, toInstall.emergency);
	}

	function watchForEmergencies() {
		checkForEmergency().catch((error: unknown) => {
			const message = errorText(error);
			if (message !== lastCheckError) log.info(`Could not check for emergency updates: ${message}`);
			lastCheckError = message;
		});
	}

	if (!values["no-ui"]) {
		const startedAt = new Date().toISOString();
		const systemStats = createStatsSampler();
		const uiHandler = createUiHandler({
			token,
			requireToken: !isLoopback(values["ui-host"]),
			state: () => ({
				version: VERSION,
				startedAt,
				dataDir: dir,
				apiAddress: `${bracket(values.host)}:${api.port}`,
				link: serverLink(apiBase(publicUrl), token),
				boltz: {
					command: values.boltz,
					found: boltzFound,
					accelerator: values.cpu ? "cpu" : "gpu",
					msaServer: values["msa-server"],
					memoryLimit: memoryLimit ?? null,
				},
				system: systemStats(),
				jobs: store.list().map(toUiJob),
				log: log.recent(),
				canUpdate,
				channel,
				available,
				emergencyUpdates: canUpdate && emergencyUpdates,
				update: update?.phase === "waiting" ? { ...update, waitingFor: runningName() } : update,
			}),
			checkUpdate: async () => {
				await check();
				return available ?? toUpdateCheck(VERSION, channel, { release: null, emergency: 0, newer: [] });
			},
			update: async () => {
				if (!canUpdate) throw new Error("Updates only work for the installed binary.");
				if (updateStarting || updating()) throw new Error("An update is already running.");
				updateStarting = true;
				try {
					const { release } = await check();
					if (!release) throw new Error(`fold-server ${VERSION} is already up to date.`);
					update = { phase: "installing", version: release.version, emergency: 0 };
					void install(release, 0);
					return { version: release.version };
				} finally {
					updateStarting = false;
				}
			},
		});
		const uiServer = bun.serve({ port: uiPort, hostname: values["ui-host"], idleTimeout: 30, fetch: uiHandler });
		ui = uiServer;
		log.info(`Status page: http://${bracket(shownHost(values["ui-host"]))}:${uiServer.port}`);
	}

	queue.wake();

	if (canUpdate) {
		log.info(`Following the ${channel} update channel.`);
		if (!emergencyUpdates) log.info("Emergency updates are off (--no-emergency-updates).");
		watchForEmergencies();
		setInterval(watchForEmergencies, EMERGENCY_CHECK_MS);
	}

	const shutdown = async () => {
		if (stopping) process.exit(1);
		log.info("Stopping; a running job goes back in the queue.");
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
	printLink(config.token, publicUrlFlag ?? config.publicUrl);
} else if (command === "link") {
	const config = loadConfig(dir);
	printLink(config.token, publicUrlFlag ?? config.publicUrl);
} else if (command === "jobs") {
	const jobs = new JobStore(dir, { readOnly: true }).list();
	if (jobs.length === 0) console.log("No jobs.");
	for (const job of jobs) {
		const residues = job.chains.reduce((sum, chain) => sum + chain.sequence.length, 0);
		const where = job.position !== undefined ? ` (#${job.position + 1} in line)` : "";
		console.log(`${job.id}  ${job.status.padEnd(7)}${where}  ${job.name}  ${job.chains.length} chains, ${residues} residues`);
		if (job.error) console.log(`    ${job.error}`);
	}
} else if (command === "update") {
	runUpdate().catch((error) => fail(errorText(error)));
} else if (command === "start") {
	start().catch((error) => fail(errorText(error)));
} else {
	fail(`unknown command "${command}". Run 'fold-server help'.`);
}
