import type { Metadata } from "next";
import Link from "next/link";
import { SERVER_GUIDE_URL } from "@/utils/fold-server-api";
import { pageMetadata } from "@/utils/site-url";
import { PageShell } from "../components/page-shell";

export const metadata: Metadata = pageMetadata("/docs", "Docs");

/** One local engine supported by `fold-server`. */
type EngineDoc = {
	/** Engine display name. */
	name: string;
	/** PyPI package or binary name. */
	packageName: string;
	/** CLI override flag on `fold-server start`. */
	flag: string;
	/** Whether `fold-server engines install` can set it up. */
	autoInstall: string;
	/** Short summary of capabilities and requirements. */
	notes: string;
};

/** One CLI command documented for `fold-server`. */
type CommandDoc = {
	/** Command syntax. */
	command: string;
	/** What the command does. */
	summary: string;
};

/** One CLI option documented for `fold-server`. */
type OptionDoc = {
	/** Flag name. */
	flag: string;
	/** Default value. */
	defaultValue: string;
	/** What the flag controls. */
	meaning: string;
};

const LOCAL_ENGINE_DOCS: readonly EngineDoc[] = [
	{
		name: "Boltz-2 & Boltz-1",
		packageName: "boltz (boltz)",
		flag: "--boltz",
		autoInstall: "On request",
		notes: "Proteins, DNA, RNA, ligands, binding affinity (Boltz-2), pocket/bond constraints, and templates.",
	},
	{
		name: "Chai-1",
		packageName: "chai_lab (chai-lab)",
		flag: "--chai",
		autoInstall: "On request",
		notes: "Apache 2.0 multi-modal folding for proteins, DNA, RNA, and ligands (SMILES only).",
	},
	{
		name: "Protenix",
		packageName: "protenix (protenix)",
		flag: "--protenix",
		autoInstall: "On request",
		notes: "ByteDance open AlphaFold3 reproduction supporting proteins, nucleic acids, ligands, and covalent bonds.",
	},
	{
		name: "OpenFold3",
		packageName: "openfold3 (run_openfold)",
		flag: "--openfold3",
		autoInstall: "On request",
		notes: "Open AlphaFold3-style complex prediction for proteins, DNA, RNA, and small-molecule ligands. Downloads its weights on its first job or with fold-server engines warmup.",
	},
	{
		name: "ESMFold",
		packageName: "transformers (esmfold-hf)",
		flag: "--esmfold",
		autoInstall: "On request",
		notes: "Fast language-model protein folding with no MSA required, run through Hugging Face transformers. Downloads about 8 GB of weights and needs 16 GB of RAM, so it is only offered on machines with that much. An older esm-fold install is still used.",
	},
	{
		name: "AlphaFold3",
		packageName: "alphafold3",
		flag: "--alphafold3",
		autoInstall: "Manual",
		notes: "Needs Linux, an NVIDIA GPU and your own approved Google DeepMind weights. It has no installed command: pass --alphafold3 a script that runs python run_alphafold.py with your --model_dir and --db_dir and passes on its arguments. fold-server engines alphafold3 prints these steps.",
	},
];

const COMMAND_DOCS: readonly CommandDoc[] = [
	{ command: "fold-server start", summary: "Start the server and print its connection link" },
	{ command: "fold-server link", summary: "Print the admin connection link again" },
	{ command: "fold-server engines list", summary: "Show which local folding engines are installed or missing" },
	{ command: "fold-server engines install [names...]", summary: "Install the named engines into isolated venvs, or ask which ones" },
	{ command: "fold-server engines warmup [names...]", summary: "Fold a tiny protein with each engine so it downloads its weights now" },
	{ command: "fold-server engines alphafold3", summary: "Print the steps for setting up AlphaFold3 by hand" },
	{ command: "fold-server name [<name>]", summary: "Show or set the display name the printed link carries to the site" },
	{ command: "fold-server jobs", summary: "List queued, running, and completed jobs in the terminal" },
	{ command: "fold-server submit <file> [--model <engine>]", summary: "Queue a .fasta or Boltz .yaml file directly from the CLI" },
	{ command: "fold-server export <id> [out.zip]", summary: "Export a completed job as a reproducible ZIP bundle" },
	{ command: "fold-server cancel <id> / retry <id>", summary: "Cancel a running/queued job or requeue a failed one" },
	{ command: "fold-server user add|list|revoke <name>", summary: "Create, inspect, or revoke per-user bearer links" },
	{ command: "fold-server update [--channel stable|beta]", summary: "Update fold-server, then ask about any missing engines" },
	{ command: "fold-server token --rotate", summary: "Generate a new admin access token and invalidate old links" },
];

const OPTION_DOCS: readonly OptionDoc[] = [
	{ flag: "--port / --host", defaultValue: "8765 / 127.0.0.1", meaning: "Address and port for the local HTTP API" },
	{ flag: "--public-url <url>", defaultValue: "(none)", meaning: "HTTPS tunnel URL (e.g. Tailscale) embedded in printed links and remembered" },
	{ flag: "--gpus <list>", defaultValue: "(none)", meaning: "Comma-separated CUDA GPU IDs (e.g. 0,1) spawning one worker per GPU" },
	{ flag: "--workers <n>", defaultValue: "1", meaning: "Concurrent worker slots when --gpus is not given" },
	{ flag: "--cpu", defaultValue: "off", meaning: "Run local engines on CPU instead of GPU (much slower)" },
	{ flag: "--max-memory <size>", defaultValue: "75%", meaning: "Linux systemd RAM cap per job (overflow swaps instead of killing the server)" },
	{ flag: "--msa-server / --msa-server-url", defaultValue: "off", meaning: "Use public ColabFold or a private local MMseqs2 MSA server by default" },
	{ flag: "--no-engines", defaultValue: "off", meaning: "Do not ask about installing Python engines during install.sh or fold-server update" },
	{ flag: "--python <path>", defaultValue: "auto", meaning: "Python for engine venvs (default: the newest python3.X each engine supports, then python3, then one uv downloads)" },
	{ flag: "--no-telemetry / --telemetry", defaultValue: "on", meaning: "Stop (or restart) the anonymous daily heartbeat: install id, version, channel, emergency updates on/off; remembered" },
	{ flag: "--channel <stable|beta>", defaultValue: "current", meaning: "Switch update channel between prod full releases and main betas (nightly still works as the old name for beta)" },
	{ flag: "--data-dir <dir>", defaultValue: "~/.local/share/fold-server", meaning: "Directory storing jobs, results, tokens, and managed engine venvs" },
];

const codeCls = "rounded-lg border border-line/40 bg-line/5 px-3 py-2 font-mono text-xs overflow-x-auto whitespace-pre";

export default function DocsPage() {
	return (
		<PageShell>
			<div className="flex flex-col gap-3 pb-8 border-b-2 border-line">
				<h1 className="text-4xl sm:text-5xl font-bold">Documentation</h1>
				<p className="text-lg text-secondary-font-color max-w-[42rem]">
					How to use Protein Fold Predictor&apos;s cloud models and design tools, and how to install, update, and share your own multi-engine{" "}
					<code className="font-mono">fold-server</code>.
				</p>
			</div>

			<section id="cloud" className="grid grid-cols-[minmax(0,1fr)] gap-4 py-8 border-b border-line/25 md:grid-cols-[14rem_minmax(0,1fr)]">
				<div>
					<h2 className="text-2xl font-bold">Cloud models &amp; design</h2>
					<p className="text-secondary-font-color">Ready in the browser with no local setup.</p>
				</div>
				<div className="flex flex-col gap-4">
					<p>
						The workbench connects to NVIDIA BioNeMo for cloud structure prediction with <strong>Boltz-2</strong> (OpenFold3 runs on a fold-server only), fast{" "}
						<strong>NVIDIA MSA Search</strong> (selectable under <em>Run &gt; Prediction options</em> or from the single-sequence banner),
						and generative protein design under the <strong>Design</strong> menu:
					</p>
					<ul className="grid gap-3 sm:grid-cols-3">
						<li className="border-l-2 border-line pl-3 flex flex-col gap-0.5">
							<span className="font-bold">RFdiffusion</span>
							<span className="text-sm text-secondary-font-color">De novo protein backbones, motif scaffolding, and binder design (up to 50 diffusion steps).</span>
						</li>
						<li className="border-l-2 border-line pl-3 flex flex-col gap-0.5">
							<span className="font-bold">ProteinMPNN</span>
							<span className="text-sm text-secondary-font-color">Inverse folding to design candidate sequences for any 3D backbone.</span>
						</li>
						<li className="border-l-2 border-line pl-3 flex flex-col gap-0.5">
							<span className="font-bold">RFD4-Proteina</span>
							<span className="text-sm text-secondary-font-color">Structure and sequence generation together. It needs an annotated mmCIF input file.</span>
						</li>
					</ul>
					<p className="text-sm text-secondary-font-color">
						Need strict privacy? Turn on <strong>Private / Local-only mode</strong> in Settings &gt; Fold servers so sequences and structures never leave your own server.
					</p>
				</div>
			</section>

			<section id="install" className="grid grid-cols-[minmax(0,1fr)] gap-4 py-8 border-b border-line/25 md:grid-cols-[14rem_minmax(0,1fr)]">
				<div>
					<h2 className="text-2xl font-bold">Install fold-server</h2>
					<p className="text-secondary-font-color">Linux &amp; macOS (x64 and arm64).</p>
				</div>
				<div className="flex flex-col gap-3">
					<p>
						Run this one command on the computer with your GPU (or CPU). It is all a new server needs. It verifies the release checksum, installs{" "}
						<code className="font-mono">fold-server</code> to <code className="font-mono">~/.local/bin</code>, and asks three things:
					</p>
					<pre className={codeCls}>{`curl -fsSL https://github.com/Mooshay105/protein-fold-predictor/releases/latest/download/install.sh | sh`}</pre>
					<ol className="list-decimal pl-5 flex flex-col gap-1.5 text-secondary-font-color">
						<li>
							<strong className="text-font-color">A name for the server.</strong> The link it prints carries the name, so the site fills it in when you add the server.
							Change it later with <code className="font-mono">fold-server name</code>.
						</li>
						<li>
							<strong className="text-font-color">Which models to install.</strong> Nothing is installed without your answer. Each model gets its own Python virtual environment
							under <code className="font-mono break-all">~/.local/share/fold-server/engines/</code> with its own PyTorch. When your system Python is too new for a model (Ubuntu 26 ships
							3.14), fold-server downloads a supported Python with a pinned, checksum-checked uv into its own folder. Nothing is installed system-wide.
						</li>
						<li>
							<strong className="text-font-color">Whether to run it in the background</strong> as a systemd user service that starts with the computer (Linux).
						</li>
					</ol>
					<p>
						Each new model then folds one tiny protein so it downloads its weights right away (<code className="font-mono">fold-server engines warmup</code>). Expect roughly
						10 GB per model and, on a CPU, several minutes per model. Without an NVIDIA GPU the script adds <code className="font-mono">--cpu</code> for you. It ends by printing the
						link to add under Settings &gt; Fold servers. Run the same command again to update.
					</p>
					<p className="text-sm text-secondary-font-color">
						Create the systemd user service without being asked, with your own server options:
					</p>
					<pre className={codeCls}>{`curl -fsSL https://github.com/Mooshay105/protein-fold-predictor/releases/latest/download/install.sh \\\n  | FOLD_SERVER_ARGS="--public-url https://gpu.example.ts.net" sh -s -- --service`}</pre>
					<p className="text-sm text-secondary-font-color">
						Pass <code className="font-mono">--no-engines</code> to skip the question and manage Python environments yourself:
					</p>
					<pre className={codeCls}>{`curl -fsSL https://github.com/Mooshay105/protein-fold-predictor/releases/latest/download/install.sh | sh -s -- --no-engines`}</pre>
				</div>
			</section>

			<section id="engines" className="grid grid-cols-[minmax(0,1fr)] gap-4 py-8 border-b border-line/25 md:grid-cols-[14rem_minmax(0,1fr)]">
				<div>
					<h2 className="text-2xl font-bold">Local engines</h2>
					<p className="text-secondary-font-color">Isolated venvs so dependencies never clash.</p>
				</div>
				<div className="flex flex-col gap-3">
					<p>
						At startup, <code className="font-mono">fold-server</code> checks explicit CLI flags first, then <code className="font-mono">PATH</code>, then its managed virtual environments in{" "}
						<code className="font-mono">&lt;dataDir&gt;/engines/</code>. It looks again each time it starts, so restart it after installing an engine.
						Engines fetch their own weights on their first job; <code className="font-mono">fold-server engines warmup</code> runs that first job for you.
					</p>
					<div className="overflow-x-auto border border-line/30 rounded-lg">
						<table className="w-full text-sm">
							<thead>
								<tr className="text-left border-b border-line/30">
									<th className="px-2.5 py-1.5">Engine</th>
									<th className="px-2.5 py-1.5">Package (CLI)</th>
									<th className="px-2.5 py-1.5">Flag</th>
									<th className="px-2.5 py-1.5">Auto</th>
									<th className="px-2.5 py-1.5">Details</th>
								</tr>
							</thead>
							<tbody>
								{LOCAL_ENGINE_DOCS.map((eng) => (
									<tr key={eng.name} className="border-b border-line/15 last:border-b-0 align-top">
										<td className="px-2.5 py-1.5 font-semibold whitespace-nowrap">{eng.name}</td>
										<td className="px-2.5 py-1.5 font-mono text-xs whitespace-nowrap">{eng.packageName}</td>
										<td className="px-2.5 py-1.5 font-mono text-xs whitespace-nowrap">{eng.flag}</td>
										<td className="px-2.5 py-1.5 whitespace-nowrap">{eng.autoInstall}</td>
										<td className="px-2.5 py-1.5 text-secondary-font-color">{eng.notes}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<pre className={codeCls}>{`fold-server engines list\nfold-server engines install\nfold-server engines install boltz chai1\nfold-server engines warmup`}</pre>
				</div>
			</section>

			<section id="connect" className="grid grid-cols-[minmax(0,1fr)] gap-4 py-8 border-b border-line/25 md:grid-cols-[14rem_minmax(0,1fr)]">
				<div>
					<h2 className="text-2xl font-bold">Connect &amp; share</h2>
					<p className="text-secondary-font-color">Personal use or shared lab organizations.</p>
				</div>
				<div className="flex flex-col gap-3">
					<p>
						Start the server with <code className="font-mono">fold-server start</code> (add <code className="font-mono">--cpu</code> if there is no GPU). It prints a secret connection link like{" "}
						<code className="font-mono break-all">http://127.0.0.1:8765/#token=...</code>.
					</p>
					<ul className="list-disc pl-5 flex flex-col gap-1.5 text-secondary-font-color">
						<li>
							<strong className="text-font-color">Personal use:</strong> Paste the link under <em>Settings &gt; Fold servers &gt; Your fold-server</em>.
						</li>
						<li>
							<strong className="text-font-color">Lab organizations:</strong> Sign in, pick an organization, and as an admin add the link in <em>Settings &gt; Fold servers</em>. Members get short-lived signed tickets automatically without ever seeing the admin token, and admins can monitor CPU/RAM, jobs, logs, installed engines, and updates.
						</li>
						<li>
							<strong className="text-font-color">Remote devices:</strong> Browsers require HTTPS for non-localhost servers. Put <code className="font-mono">fold-server</code> behind Tailscale Serve or a Cloudflare tunnel and pass <code className="font-mono">--public-url</code>:
						</li>
					</ul>
					<pre className={codeCls}>{`tailscale serve --bg 8765\nfold-server start --public-url https://my-machine.my-tailnet.ts.net`}</pre>
				</div>
			</section>

			<section id="update" className="grid grid-cols-[minmax(0,1fr)] gap-4 py-8 border-b border-line/25 md:grid-cols-[14rem_minmax(0,1fr)]">
				<div>
					<h2 className="text-2xl font-bold">Updating</h2>
					<p className="text-secondary-font-color">In-app updates and release channels.</p>
				</div>
				<div className="flex flex-col gap-3">
					<p>
						Organization admins can click <strong>Update and restart</strong> in <em>Settings &gt; Fold servers</em>. It verifies the SHA-256 checksum, replaces the binary, waits for a running job to finish, and restarts cleanly. It never installs engines. Or run{" "}
						<code className="font-mono">fold-server update</code> on the machine: it replaces the binary (you restart the server yourself), then on a terminal asks whether to install any missing engines. Pass <code className="font-mono">--no-engines</code> to skip that question.
					</p>
					<pre className={codeCls}>{`fold-server update                     # latest release on current channel\nfold-server update --channel beta      # switch to main beta prereleases\nfold-server update --channel nightly   # the same, on servers older than the first beta\nfold-server update --channel stable    # switch back to prod full releases`}</pre>
				</div>
			</section>

			<section id="reference" className="grid grid-cols-[minmax(0,1fr)] gap-4 py-8 md:grid-cols-[14rem_minmax(0,1fr)]">
				<div>
					<h2 className="text-2xl font-bold">CLI reference</h2>
					<p className="text-secondary-font-color">Common commands and startup flags.</p>
				</div>
				<div className="flex flex-col gap-4">
					<div className="overflow-x-auto border border-line/30 rounded-lg">
						<table className="w-full text-sm">
							<thead>
								<tr className="text-left border-b border-line/30">
									<th className="px-2.5 py-1.5">Command</th>
									<th className="px-2.5 py-1.5">Purpose</th>
								</tr>
							</thead>
							<tbody>
								{COMMAND_DOCS.map((item) => (
									<tr key={item.command} className="border-b border-line/15 last:border-b-0 align-top">
										<td className="px-2.5 py-1.5 font-mono text-xs whitespace-nowrap">{item.command}</td>
										<td className="px-2.5 py-1.5 text-secondary-font-color">{item.summary}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>

					<div className="overflow-x-auto border border-line/30 rounded-lg">
						<table className="w-full text-sm">
							<thead>
								<tr className="text-left border-b border-line/30">
									<th className="px-2.5 py-1.5">Option</th>
									<th className="px-2.5 py-1.5">Default</th>
									<th className="px-2.5 py-1.5">Meaning</th>
								</tr>
							</thead>
							<tbody>
								{OPTION_DOCS.map((opt) => (
									<tr key={opt.flag} className="border-b border-line/15 last:border-b-0 align-top">
										<td className="px-2.5 py-1.5 font-mono text-xs whitespace-nowrap">{opt.flag}</td>
										<td className="px-2.5 py-1.5 font-mono text-xs whitespace-nowrap">{opt.defaultValue}</td>
										<td className="px-2.5 py-1.5 text-secondary-font-color">{opt.meaning}</td>
									</tr>
								))}
							</tbody>
						</table>
					</div>

					<p className="text-sm text-secondary-font-color">
						Looking for Docker, Apptainer/Slurm, HTTP API endpoints, or the zero-dependency Python client? Read the full{" "}
						<a href={SERVER_GUIDE_URL} target="_blank" rel="noreferrer" className="underline hover:text-font-color">
							server README on GitHub
						</a>
						, or check the{" "}
						<Link href="/credits" className="underline hover:text-font-color">
							Credits
						</Link>{" "}
						page.
					</p>
				</div>
			</section>
		</PageShell>
	);
}
