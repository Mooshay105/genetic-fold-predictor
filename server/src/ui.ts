import { timingSafeEqual } from "node:crypto";
import { Job, JobStatus, JobSummary, ServerMsaMode, jobResidues } from "../../utils/fold-server-api";
import { JobProgress } from "../../utils/types";
import { LogLine, errorText } from "./log";
import { ICON } from "./icon";
import { SystemStats } from "./system";
import { Channel, Emergency, UpdateCheck } from "./update";

/** One job as the status page shows it. */
export type UiJob = {
	/** Job ID. */
	id: string;
	/** Job name. */
	name: string;
	/** Current status. */
	status: JobStatus;
	/** Jobs ahead of it, for queued jobs. */
	position?: number;
	/** Number of chains. */
	chains: number;
	/** Total polymer residues. */
	residues: number;
	/** Optional owner tag (multi-user mode). */
	owner?: string;
	/** Live progress stage when running. */
	progress?: JobProgress;
	/** Compact confidence summary when done. */
	summary?: JobSummary;
	/** When it was created. */
	createdAt: string;
	/** When the current or last run started. */
	startedAt?: string;
	/** When the last run finished. */
	finishedAt?: string;
	/** Why the last run failed. */
	error?: string;
};

/** Everything the status page shows. */
export type UiState = {
	/** Running version. */
	version: string;
	/** When the server started, as an ISO timestamp. */
	startedAt: string;
	/** Where jobs and the token live. */
	dataDir: string;
	/** Address the API listens on. */
	apiAddress: string;
	/** Link to paste into the site. */
	link: string;
	/** How Boltz is run. */
	boltz: {
		/** The command. */
		command: string;
		/** Whether the command was found. */
		found: boolean;
		/** CPU or GPU. */
		accelerator: "cpu" | "gpu";
		/** Whether an MSA server is enabled by default. */
		msaServer: boolean;
		/** MSA privacy mode (`none`, `local`, or `public-colabfold`). */
		msaMode?: ServerMsaMode;
		/** Number of concurrent worker slots. */
		workers?: number;
		/** Configured GPU device IDs. */
		gpus?: string[];
		/** Most RAM one job may use, or null when there is no limit. */
		memoryLimit: string | null;
	};
	/** CPU, RAM and swap use of the machine. */
	system: SystemStats;
	/** Jobs, newest first. */
	jobs: UiJob[];
	/** Recent log lines, oldest first. */
	log: LogLine[];
	/** Whether this binary can update itself. */
	canUpdate: boolean;
	/** Update channel the server follows. */
	channel: Channel;
	/** What the last update check found, with the update notice of every newer release, or null before the first check. */
	available: UpdateCheck | null;
	/** Whether the server installs emergency releases by itself. */
	emergencyUpdates: boolean;
	/** The update started from the status page, or null when none has been started. */
	update: UpdateStatus | null;
};

/** Where an update started from the status page has got to. */
export type UpdateStatus = {
	phase: "installing" | "waiting" | "restarting" | "manual" | "failed";
	version: string;
	waitingFor?: string | null;
	command?: string;
	error?: string;
	emergency?: Emergency;
};

/** What the status page handler needs. */
export type UiOptions = {
	state: () => UiState;
	token: string;
	requireToken: boolean;
	checkUpdate: () => Promise<UpdateCheck>;
	update: () => Promise<{ version: string }>;
};

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);
const UI_HEADER = "X-Fold-Server";

/**
 * Turns a job into the summary the status page shows (omitting raw sequences).
 */
export function toUiJob(job: Job): UiJob {
	return {
		id: job.id,
		name: job.name,
		status: job.status,
		position: job.position,
		chains: job.chains.length,
		residues: jobResidues(job),
		...(job.owner ? { owner: job.owner } : {}),
		...(job.progress ? { progress: job.progress } : {}),
		...(job.summary ? { summary: job.summary } : {}),
		createdAt: job.createdAt,
		startedAt: job.startedAt,
		finishedAt: job.finishedAt,
		error: job.error,
	};
}

/**
 * Tells whether a listen address only accepts connections from this machine.
 */
export function isLoopback(host: string): boolean {
	return host === "localhost" || host === "127.0.0.1" || host === "::1";
}

function json(status: number, body: unknown): Response {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
	});
}

function sameToken(given: string, expected: string): boolean {
	const a = Buffer.from(given);
	const b = Buffer.from(expected);
	return a.length === b.length && timingSafeEqual(a, b);
}

function hostName(header: string | null): string {
	if (!header) return "";
	const host = header.toLowerCase();
	if (host.startsWith("[")) return host.slice(0, host.indexOf("]") + 1);
	return host.split(":")[0];
}

/**
 * Builds the fetch-style handler for the status page.
 */
export function createUiHandler(options: UiOptions): (request: Request) => Promise<Response> {
	return async (request) => {
		const url = new URL(request.url);
		const headers = { "X-Frame-Options": "DENY", "Referrer-Policy": "no-referrer" };

		if (!options.requireToken && !LOOPBACK_HOSTS.has(hostName(request.headers.get("Host")))) {
			return new Response("Open the status page at http://localhost instead.\n", { status: 421 });
		}

		if (url.pathname === "/" && request.method === "GET") {
			return new Response(PAGE, {
				headers: { ...headers, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
			});
		}
		if (url.pathname === "/favicon.svg" && request.method === "GET") {
			return new Response(ICON, {
				headers: { ...headers, "Content-Type": "image/svg+xml", "Cache-Control": "max-age=86400" },
			});
		}
		if (!url.pathname.startsWith("/ui/")) return json(404, { error: "not found" });

		if (options.requireToken) {
			const auth = request.headers.get("Authorization") ?? "";
			if (!sameToken(auth.startsWith("Bearer ") ? auth.slice(7) : "", options.token)) {
				return json(401, { error: "missing or wrong token" });
			}
		}

		if (url.pathname === "/ui/state" && request.method === "GET") return json(200, options.state());

		if (request.method === "POST" && request.headers.get(UI_HEADER) !== "1") {
			return json(403, { error: "missing X-Fold-Server header" });
		}
		try {
			if (url.pathname === "/ui/update/check" && request.method === "POST") {
				return json(200, await options.checkUpdate());
			}
			if (url.pathname === "/ui/update" && request.method === "POST") {
				return json(202, await options.update());
			}
		} catch (error) {
			return json(502, { error: errorText(error) });
		}
		return json(404, { error: "not found" });
	};
}

/** The status page: one self-contained HTML document that polls `/ui/state`. */
const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>fold-server</title>
<link rel="icon" type="image/svg+xml" href="/favicon.svg">
<style>
:root { --bg: #f6f6f4; --panel: #ffffff; --text: #1d1d1b; --muted: #6b6b66; --line: #dddcd6; --ok: #1f7a3d; --bad: #b3261e; --run: #2457c5; --accent: #1d1d1b; color-scheme: light; }
@media (prefers-color-scheme: dark) { :root { --bg: #111110; --panel: #1b1b19; --text: #ececea; --muted: #9a9a94; --line: #2e2e2b; --ok: #5cc97f; --bad: #ff7b72; --run: #7aa2ff; --accent: #ececea; color-scheme: dark; } }
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--text); font: 15px/1.5 system-ui, sans-serif; }
main { max-width: 960px; margin: 0 auto; padding: 24px 16px 48px; display: grid; gap: 16px; }
#app { display: grid; gap: 16px; }
header { display: flex; flex-wrap: wrap; align-items: baseline; gap: 8px 16px; }
h1 { font-size: 22px; margin: 0; }
h2 { font-size: 15px; margin: 0 0 10px; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); }
section { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 16px; }
.muted { color: var(--muted); }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 12px; }
.stat b { display: block; font-size: 22px; }
.bar { height: 6px; border-radius: 3px; background: var(--line); overflow: hidden; margin-top: 4px; }
.bar span { display: block; height: 100%; width: 0; background: var(--run); transition: width .4s; }
.bar.high span { background: var(--bad); }
.row { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
code, pre, .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13px; }
.link { flex: 1; min-width: 0; overflow-wrap: anywhere; padding: 6px 8px; border: 1px solid var(--line); border-radius: 6px; }
button, input { font: inherit; color: inherit; }
button { border: 1px solid var(--accent); background: transparent; border-radius: 6px; padding: 5px 12px; cursor: pointer; }
button.primary { background: var(--accent); color: var(--bg); }
button:disabled { opacity: .4; cursor: not-allowed; }
input { border: 1px solid var(--line); background: var(--bg); border-radius: 6px; padding: 5px 8px; flex: 1; min-width: 0; }
table { width: 100%; border-collapse: collapse; }
th, td { text-align: left; padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: top; }
th { color: var(--muted); font-weight: 500; font-size: 13px; }
.table { overflow-x: auto; }
.done { color: var(--ok); } .failed { color: var(--bad); } .running { color: var(--run); } .cancelled { color: var(--muted); }
.error { color: var(--bad); font-size: 13px; overflow-wrap: anywhere; }
.sub { color: var(--muted); font-size: 12px; }
.notes { display: grid; gap: 12px; margin-top: 12px; }
.notes article { border-top: 1px solid var(--line); padding-top: 10px; }
.notes h3 { font-size: 15px; margin: 0 0 4px; display: flex; flex-wrap: wrap; gap: 4px 10px; align-items: baseline; }
.notes h3 a { color: var(--muted); font-size: 13px; font-weight: 400; }
.notice { white-space: pre-wrap; overflow-wrap: anywhere; margin: 0; }
.tag { font-size: 12px; font-weight: 500; border: 1px solid var(--line); border-radius: 4px; padding: 0 6px; color: var(--muted); }
.tag.urgent { color: var(--bad); border-color: var(--bad); }
pre { margin: 0; max-height: 360px; overflow: auto; white-space: pre-wrap; overflow-wrap: anywhere; }
.dot { width: 9px; height: 9px; border-radius: 50%; display: inline-block; background: var(--ok); }
.dot.off { background: var(--bad); }
[hidden] { display: none !important; }
</style>
</head>
<body>
<main>
<header><h1>fold-server</h1><span class="muted" id="version"></span><span class="row"><span class="dot" id="dot"></span><span class="muted" id="conn">Connecting...</span></span></header>

<section id="login" hidden>
<h2>Sign in</h2>
<p class="muted">This status page is reachable from other machines, so it needs the access token. Run <code>fold-server link</code> on the server to see it.</p>
<form class="row" id="login-form"><input id="token" type="password" placeholder="Access token" autocomplete="off"><button class="primary">Open</button></form>
</section>

<div id="app" hidden>
<section>
<h2>Overview</h2>
<div class="grid">
<div class="stat"><span class="muted">Queued</span><b id="queued">0</b></div>
<div class="stat"><span class="muted">Running</span><b id="running">0</b></div>
<div class="stat"><span class="muted">Done</span><b id="done">0</b></div>
<div class="stat"><span class="muted">Failed</span><b id="failed">0</b></div>
</div>
<p class="muted" id="details"></p>
<p class="error" id="boltz-warning" hidden></p>
</section>

<section>
<h2>Machine</h2>
<div class="grid">
<div class="stat"><span class="muted">CPU</span><b id="cpu">-</b><div class="bar" id="cpu-bar"><span></span></div><span class="muted" id="cpu-detail"></span></div>
<div class="stat"><span class="muted">RAM</span><b id="ram">-</b><div class="bar" id="ram-bar"><span></span></div><span class="muted" id="ram-detail"></span></div>
<div class="stat"><span class="muted">Swap</span><b id="swap">-</b><div class="bar" id="swap-bar"><span></span></div><span class="muted" id="swap-detail"></span></div>
</div>
</section>

<section>
<h2>Link for the site</h2>
<div class="row"><span class="link mono" id="link"></span><button id="copy">Copy</button></div>
<p class="muted">Paste this into My server on Genetic Fold Predictor. Treat it like a password.</p>
</section>

<section>
<h2>Jobs</h2>
<div class="table"><table><thead><tr><th>Name</th><th>Status</th><th>Size</th><th>Metrics</th><th>Created</th><th>Time</th></tr></thead><tbody id="jobs"></tbody></table></div>
<p class="muted" id="no-jobs">No jobs yet.</p>
</section>

<section>
<h2>Updates</h2>
<div class="row"><span id="update-text" class="muted">Not checked yet.</span><span style="flex:1"></span><button id="check">Check for updates</button><button class="primary" id="update" hidden>Update and restart</button></div>
<p class="error" id="update-error" hidden></p>
<div class="notes" id="notes" hidden></div>
<p class="muted" id="channel-text" hidden></p>
<p class="muted" id="emergency-text" hidden></p>
</section>

<section>
<h2>Log</h2>
<pre id="log"></pre>
</section>
</div>
</main>
<script>
const $ = (id) => document.getElementById(id);
let token = "";
try { token = sessionStorage.getItem("fold-server-token") || ""; } catch {}
let restartingFrom = null;
let shownUpdate = "null";
let shownAvailable = "null";
let checking = false;

function headers() {
  const h = { "X-Fold-Server": "1" };
  if (token) h.Authorization = "Bearer " + token;
  return h;
}

async function call(path, method) {
  const response = await fetch(path, { method: method || "GET", headers: headers() });
  const body = await response.json().catch(() => ({}));
  if (response.status === 401) { showLogin(); throw new Error("unauthorised"); }
  if (!response.ok) throw new Error(body.error || "HTTP " + response.status);
  return body;
}

function showLogin() { $("login").hidden = false; $("app").hidden = true; $("conn").textContent = "Needs token"; $("dot").classList.add("off"); }

function duration(start, end) {
  if (!start) return "";
  const ms = (end ? Date.parse(end) : Date.now()) - Date.parse(start);
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60);
  return h ? h + " h " + m + " min" : m ? m + " min " + (s % 60) + " s" : s + " s";
}

function updateText(update) {
  const prefix = update.emergency ? "Level " + update.emergency + " emergency update. " : "";
  return prefix + phaseText(update);
}

function phaseText(update) {
  if (update.phase === "waiting" && update.emergency === 1) return "v" + update.version + " is installed. Stopping the running job; it goes back in the queue.";
  if (update.phase === "installing") return "Downloading and checking v" + update.version + ". This can take a few minutes on a slow connection.";
  if (update.phase === "waiting" && update.waitingFor) return "v" + update.version + " is installed. The server restarts into it when " + JSON.stringify(update.waitingFor) + " finishes; queued jobs wait and then continue.";
  if (update.phase === "manual") return "Installed v" + update.version + ". Run " + JSON.stringify(update.command) + " to start it.";
  if (update.phase === "failed") return "Update to v" + update.version + " failed.";
  return "Installed v" + update.version + ". Restarting...";
}

function showUpdate(update) {
  $("update-error").hidden = !(update && update.error);
  $("update-error").textContent = (update && update.error) || "";
  if (!update) return;
  const busy = update.phase === "installing" || update.phase === "waiting" || update.phase === "restarting";
  $("update-text").textContent = updateText(update);
  $("update").hidden = update.phase !== "failed";
  $("check").disabled = busy;
}

function showAvailable(result) {
  if (!result) return;
  $("update-text").textContent = result.available ? "v" + result.latest + " is available (you have v" + result.current + ")." : "Up to date (v" + result.current + ").";
  $("update").hidden = !result.available;
  const notes = $("notes");
  notes.textContent = "";
  for (const release of result.newer) {
    const article = document.createElement("article");
    const title = document.createElement("h3");
    title.appendChild(document.createTextNode("What's new in v" + release.version));
    if (release.version.includes("-n")) { const tag = document.createElement("span"); tag.className = "tag"; tag.textContent = "Nightly"; title.appendChild(tag); }
    if (release.emergency) { const tag = document.createElement("span"); tag.className = "tag urgent"; tag.textContent = "Emergency level " + release.emergency; title.appendChild(tag); }
    if (release.url.startsWith("https://github.com/")) { const link = document.createElement("a"); link.href = release.url; link.target = "_blank"; link.rel = "noopener noreferrer"; link.textContent = "Release page"; title.appendChild(link); }
    const notice = document.createElement("p");
    notice.className = "notice";
    (release.notice || "This release has no update notice.").split("\\n").forEach((line, i) => {
      if (i > 0) notice.appendChild(document.createTextNode("\\n"));
      const heading = line.match(/^#{1,6} +(.*)$/);
      if (!heading) { notice.appendChild(document.createTextNode(line)); return; }
      const strong = document.createElement("strong");
      strong.textContent = heading[1];
      notice.appendChild(strong);
    });
    article.append(title, notice);
    notes.appendChild(article);
  }
  notes.hidden = result.newer.length === 0;
}

function statusText(job) {
  if (job.status === "queued") return job.position ? "Queued, #" + (job.position + 1) + " in line" : "Queued, next up";
  if (job.status === "running") {
    if (job.progress) {
      const pct = job.progress.percent !== undefined ? " (" + job.progress.percent + "%)" : "";
      return job.progress.stage + pct;
    }
    return "Predicting";
  }
  if (job.status === "cancelled") return "Cancelled";
  return job.status === "done" ? "Done" : "Failed";
}

function metricsText(job) {
  if (!job.summary) return "";
  const parts = [];
  if (job.summary.meanPlddt !== undefined) parts.push("pLDDT " + job.summary.meanPlddt.toFixed(1));
  if (job.summary.ptm !== undefined) parts.push("pTM " + job.summary.ptm.toFixed(2));
  if (job.summary.iptm !== undefined) parts.push("ipTM " + job.summary.iptm.toFixed(2));
  return parts.join(" · ");
}

function gb(bytes) { return (bytes / 1073741824).toFixed(1) + " GB"; }

function meter(id, percent, text, detail) {
  $(id).textContent = text;
  $(id + "-detail").textContent = detail;
  const bar = $(id + "-bar");
  bar.hidden = percent === null;
  bar.classList.toggle("high", percent !== null && percent >= 90);
  bar.firstElementChild.style.width = (percent || 0) + "%";
}

function showSystem(system) {
  const cpu = system.cpuPercent;
  meter("cpu", cpu, cpu === null ? "Measuring..." : cpu + "%", system.cores + (system.cores === 1 ? " core" : " cores") + " · load " + system.load.toFixed(2));
  const ram = Math.round((system.memory.used / system.memory.total) * 100);
  meter("ram", ram, ram + "%", gb(system.memory.used) + " of " + gb(system.memory.total));
  const swap = system.swap;
  const swapPercent = swap ? Math.round((swap.used / swap.total) * 100) : null;
  meter("swap", swapPercent, swap ? swapPercent + "%" : "None", swap ? gb(swap.used) + " of " + gb(swap.total) : "No swap, or it cannot be read here");
}

function cell(row, text, cls) { const td = document.createElement("td"); td.textContent = text; if (cls) td.className = cls; row.appendChild(td); return td; }

function render(state) {
  $("login").hidden = true; $("app").hidden = false;
  $("dot").classList.remove("off");
  $("conn").textContent = "Up " + duration(state.startedAt);
  $("version").textContent = "v" + state.version;
  if (restartingFrom && state.version !== restartingFrom) { restartingFrom = null; $("update-text").textContent = "Updated to v" + state.version + "."; $("update").hidden = true; $("check").disabled = false; }
  const counts = { queued: 0, running: 0, done: 0, failed: 0 };
  for (const job of state.jobs) { if (job.status in counts) counts[job.status]++; }
  for (const key in counts) $(key).textContent = counts[key];
  const msaDesc = state.boltz.msaMode === "local" ? "with local MSA server" : state.boltz.msaServer ? "with the ColabFold MSA server" : ", single-sequence MSAs";
  const workerDesc = (state.boltz.workers && state.boltz.workers > 1) ? " · " + state.boltz.workers + " workers" + (state.boltz.gpus && state.boltz.gpus.length ? " (GPUs " + state.boltz.gpus.join(",") + ")" : "") : "";
  $("details").textContent = "API on " + state.apiAddress + " · Boltz on " + state.boltz.accelerator.toUpperCase() + " " + msaDesc + workerDesc + (state.boltz.memoryLimit ? " · up to " + state.boltz.memoryLimit + " RAM per job" : " · no RAM limit") + " · data in " + state.dataDir;
  showSystem(state.system);
  $("boltz-warning").hidden = state.boltz.found;
  $("boltz-warning").textContent = 'The Boltz command "' + state.boltz.command + '" was not found, so jobs will fail. Install it with "pip install boltz" or pass --boltz.';
  $("link").textContent = state.link;
  $("check").hidden = !state.canUpdate;
  if (!state.canUpdate) $("update-text").textContent = "Updates only work for the installed binary, not when running from source.";
  $("channel-text").hidden = !state.canUpdate;
  $("channel-text").textContent = state.channel === "nightly" ? "Update channel: nightly, which also gets builds from main. Run 'fold-server update --channel stable' to go back to full releases only." : "Update channel: stable, full releases only. Run 'fold-server update --channel nightly' to also get builds from main.";
  $("emergency-text").hidden = !state.canUpdate;
  $("emergency-text").textContent = state.emergencyUpdates ? "Emergency releases install by themselves: level 1 stops running jobs and updates at once, level 2 waits for the running job." : "Emergency updates are off (--no-emergency-updates).";
  if (state.update && (state.update.phase === "waiting" || state.update.phase === "restarting")) restartingFrom = state.version;
  const updateKey = JSON.stringify(state.update);
  if (updateKey !== shownUpdate) { shownUpdate = updateKey; showUpdate(state.update); }
  const availableKey = JSON.stringify(state.available);
  const busy = state.update && state.update.phase !== "failed";
  if (state.canUpdate && !busy && !checking && !restartingFrom && availableKey !== shownAvailable) { shownAvailable = availableKey; showAvailable(state.available); }
  const body = $("jobs");
  body.textContent = "";
  for (const job of state.jobs) {
    const row = document.createElement("tr");
    const name = cell(row, job.name + (job.owner ? " (" + job.owner + ")" : ""));
    if (job.error) { const e = document.createElement("div"); e.className = "error"; e.textContent = job.error; name.appendChild(e); }
    cell(row, statusText(job), job.status);
    cell(row, job.chains + (job.chains === 1 ? " chain, " : " chains, ") + job.residues + " res");
    cell(row, metricsText(job), "sub");
    cell(row, new Date(job.createdAt).toLocaleString());
    cell(row, job.status === "queued" ? "" : duration(job.startedAt, job.finishedAt));
    body.appendChild(row);
  }
  $("no-jobs").hidden = state.jobs.length > 0;
  const log = $("log");
  const atBottom = log.scrollHeight - log.scrollTop - log.clientHeight < 40;
  log.textContent = state.log.map((line) => new Date(line.at).toLocaleTimeString() + "  " + line.text).join("\\n") || "Nothing yet.";
  if (atBottom) log.scrollTop = log.scrollHeight;
}

async function refresh() {
  try { render(await call("/ui/state")); }
  catch (error) {
    if (error.message === "unauthorised") return;
    $("dot").classList.add("off");
    $("conn").textContent = restartingFrom ? "Restarting..." : "Server not responding";
  }
}

async function check() {
  $("update-error").hidden = true;
  $("check").disabled = true;
  $("update-text").textContent = "Checking...";
  checking = true;
  try {
    const result = await call("/ui/update/check", "POST");
    shownAvailable = JSON.stringify(result);
    showAvailable(result);
  } catch (error) {
    $("update-text").textContent = "Could not check.";
    $("update-error").hidden = false; $("update-error").textContent = error.message;
  } finally { $("check").disabled = false; checking = false; }
}

async function update() {
  $("update-error").hidden = true;
  $("update").disabled = true; $("check").disabled = true;
  try {
    const result = await call("/ui/update", "POST");
    $("update").hidden = true;
    $("notes").hidden = true;
    $("update-text").textContent = updateText({ phase: "installing", version: result.version });
  } catch (error) {
    $("update-text").textContent = "Update failed.";
    $("update-error").hidden = false; $("update-error").textContent = error.message;
    $("check").disabled = false;
  } finally { $("update").disabled = false; }
}

$("login-form").addEventListener("submit", (event) => {
  event.preventDefault();
  token = $("token").value.trim();
  try { sessionStorage.setItem("fold-server-token", token); } catch {}
  refresh();
});
$("copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("link").textContent); $("copy").textContent = "Copied"; setTimeout(() => { $("copy").textContent = "Copy"; }, 1500); } catch {}
});
$("check").addEventListener("click", check);
$("update").addEventListener("click", update);
refresh();
setInterval(refresh, 3000);
</script>
</body>
</html>
`;
