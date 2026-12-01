"use client";

import Link from "next/link";
import { AccountLinks } from "./account-links";
import { useState } from "react";
import { AdvancedDialog } from "./advanced-dialog";
import { BatchDialog } from "./batch-dialog";
import { ConfidencePanel } from "./confidence-panel";
import { MoleculeViewer } from "./molecule-viewer";
import { useTheme } from "./theme";
import { useModal } from "./use-modal";
import { MODEL_LABELS, Predictor } from "./use-predictor";
import { useUniprotSearch } from "./use-uniprot-search";
import { Model } from "@/utils/actions";
import { COMMON_MODIFICATIONS } from "@/utils/bio-formats";
import {
	MOLECULE_LABELS,
	MOLECULE_UNITS,
	SEQUENCE_PLACEHOLDERS,
	invalidResidues,
	moleculeName,
} from "@/utils/chains";
import { SERVER_GUIDE_URL, describeJob, jobResidues } from "@/utils/fold-server-api";
import { countMsaSequences, parseCustomMsa } from "@/utils/msa";
import { VIEWER_BACKGROUND } from "@/utils/theme";
import { LigandFormat, MoleculeType, PredictionInput } from "@/utils/types";
import { uniprotEntryUrl } from "@/utils/uniprot";
import {
	COLOR_LABELS,
	ColorScheme,
	REPRESENTATION_LABELS,
	Representation,
} from "@/utils/viewer-style";

const control =
	"border border-line rounded px-2 py-1 bg-background disabled:opacity-40 disabled:cursor-not-allowed";
const button = `${control} hover:bg-line/10 active:bg-line/20 whitespace-nowrap cursor-pointer`;

function CrossIcon() {
	return (
		<svg
			viewBox="0 0 24 24"
			width="20"
			height="20"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			aria-hidden
		>
			<path d="M6 6L18 18M6 18L18 6" />
		</svg>
	);
}

function PlusIcon() {
	return (
		<svg
			viewBox="0 0 24 24"
			width="20"
			height="20"
			fill="none"
			stroke="currentColor"
			strokeWidth="2.5"
			strokeLinecap="round"
			aria-hidden
		>
			<path d="M12 5V19M5 12H19" />
		</svg>
	);
}

function TypeSelect({
	value,
	onChange,
	disabled,
	label,
}: {
	value: MoleculeType;
	onChange: (type: MoleculeType) => void;
	disabled?: boolean;
	label: string;
}) {
	return (
		<select
			aria-label={label}
			value={value}
			disabled={disabled}
			onChange={(event) => onChange(event.target.value as MoleculeType)}
			className={`${control} w-24 shrink-0`}
		>
			{(Object.entries(MOLECULE_LABELS) as [MoleculeType, string][]).map(([val, lbl]) => (
				<option key={val} value={val}>
					{lbl}
				</option>
			))}
		</select>
	);
}

function ChainDetails({
	input,
	index,
	p,
}: {
	input: PredictionInput;
	index: number;
	p: Predictor;
}) {
	const [modPos, setModPos] = useState("1");
	const [modCcd, setModCcd] = useState(COMMON_MODIFICATIONS[0].ccd);

	if (input.type === "ligand") {
		return (
			<div className="pl-9 pt-1 flex flex-row flex-wrap items-center gap-2 text-xs">
				<label className="flex items-center gap-1">
					Format:
					<select
						aria-label={`Ligand ${input.id} format`}
						value={input.ligandFormat ?? "smiles"}
						disabled={p.loading}
						onChange={(e) => p.updateChain(index, { ligandFormat: e.target.value as LigandFormat })}
						className={control}
					>
						<option value="smiles">SMILES</option>
						<option value="ccd">CCD code</option>
					</select>
				</label>
				<label className="flex items-center gap-1 cursor-pointer">
					<input
						type="checkbox"
						checked={Boolean(input.predictAffinity)}
						disabled={p.loading}
						onChange={(e) => p.updateChain(index, { predictAffinity: e.target.checked })}
						className="accent-line"
					/>
					Predict binding affinity
				</label>
			</div>
		);
	}

	return (
		<div className="pl-9 pt-1 flex flex-col gap-1.5 text-xs">
			<div className="flex flex-row flex-wrap items-center gap-2">
				<label className="flex items-center gap-1">
					Copies:
					<input
						type="number"
						min={1}
						max={12}
						aria-label={`Chain ${input.id} copies`}
						value={input.copies ?? 1}
						disabled={p.loading}
						onChange={(e) =>
							p.updateChain(index, { copies: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })
						}
						className={`${control} w-14`}
					/>
				</label>
				<label className="flex items-center gap-1 cursor-pointer">
					<input
						type="checkbox"
						checked={Boolean(input.cyclic)}
						disabled={p.loading}
						onChange={(e) => p.updateChain(index, { cyclic: e.target.checked })}
						className="accent-line"
					/>
					Cyclic
				</label>
				{input.type === "protein" && (
					<label className={`${button} !py-0.5 text-xs inline-flex items-center`}>
						{input.customMsa
							? `MSA: ${countMsaSequences(input.customMsa.content, input.customMsa.format)} seqs`
							: "Upload MSA (.a3m/.csv)"}
						<input
							type="file"
							accept=".a3m,.csv,.fas,.fasta"
							className="hidden"
							onChange={async (e) => {
								const file = e.target.files?.[0];
								if (!file) return;
								const res = parseCustomMsa(await file.text(), file.name);
								if (res.ok) {
									p.updateChain(index, { customMsa: res.msa });
									p.setNotice(`Attached MSA (${res.depth} sequences) to chain ${input.id}.`);
								} else {
									p.setError(res.message);
								}
								e.target.value = "";
							}}
						/>
					</label>
				)}
				{input.customMsa && (
					<button
						type="button"
						onClick={() => p.updateChain(index, { customMsa: undefined })}
						className="underline text-secondary-font-color hover:text-font-color cursor-pointer"
					>
						Remove MSA
					</button>
				)}
			</div>

			<div className="flex flex-row flex-wrap items-center gap-1.5">
				<span className="text-secondary-font-color">PTM:</span>
				<input
					type="number"
					min={1}
					max={Math.max(1, input.sequence.length)}
					value={modPos}
					onChange={(e) => setModPos(e.target.value)}
					aria-label={`Chain ${input.id} modification position`}
					className={`${control} w-16 !py-0.5`}
				/>
				<select
					value={modCcd}
					onChange={(e) => setModCcd(e.target.value)}
					aria-label={`Chain ${input.id} modification CCD`}
					className={`${control} !py-0.5`}
				>
					{COMMON_MODIFICATIONS.map((m) => (
						<option key={m.ccd} value={m.ccd}>
							{m.ccd} ({m.label})
						</option>
					))}
				</select>
				<button
					type="button"
					onClick={() => {
						const pos = Number(modPos);
						if (pos >= 1 && pos <= Math.max(1, input.sequence.length)) {
							p.addModification(index, { position: pos, ccd: modCcd });
						}
					}}
					className={`${button} !py-0.5`}
				>
					+ PTM
				</button>
			</div>

			{input.modifications && input.modifications.length > 0 && (
				<div className="flex flex-row flex-wrap gap-1">
					{input.modifications.map((m) => (
						<span
							key={`${m.position}-${m.ccd}`}
							className="inline-flex items-center gap-1 rounded border border-line/40 px-1.5 py-0.5 font-mono"
						>
							{m.position}:{m.ccd}
							<button
								type="button"
								onClick={() => p.removeModification(index, m.position)}
								className="text-secondary-font-color hover:text-font-color cursor-pointer"
								aria-label={`Remove modification at ${m.position}`}
							>
								×
							</button>
						</span>
					))}
				</div>
			)}
		</div>
	);
}

function UniprotDialog({ p }: { p: Predictor }) {
	const [text, setText] = useState("");
	const [modalRef, onBackdropClick] = useModal(p.searchOpen, () => p.setSearchOpen(false));
	const search = useUniprotSearch(text);

	return (
		<dialog
			ref={modalRef}
			onClick={onBackdropClick}
			className="m-auto w-[min(40rem,calc(100vw-2rem))] max-h-[80vh] overflow-hidden border-2 border-line rounded-2xl bg-background text-font-color p-0 backdrop:bg-black/70"
		>
			<div className="flex flex-col max-h-[calc(80vh-4px)] p-3 gap-2">
				<div className="flex flex-row justify-between items-center">
					<h2 className="text-xl font-bold">Search UniProt</h2>
					<button
						onClick={() => p.setSearchOpen(false)}
						aria-label="Close"
						className="rounded p-1 hover:bg-line/10 cursor-pointer"
					>
						<CrossIcon />
					</button>
				</div>
				<input
					type="search"
					data-autofocus
					value={text}
					onChange={(event) => setText(event.target.value)}
					placeholder="Protein name, gene or accession, e.g. insulin human or P01308"
					aria-label="Search UniProt"
					className={control}
				/>
				<ul className="overflow-y-auto flex flex-col gap-1 pr-1" aria-busy={search.loading}>
					{search.results.map((entry) => (
						<li key={entry.accession} className="flex flex-row items-stretch gap-1">
							<button
								onClick={() => p.addUniprotEntry(entry)}
								className="flex-1 min-w-0 text-left rounded px-2 py-1 hover:bg-line/10 focus-visible:bg-line/10 flex flex-row justify-between gap-4 cursor-pointer"
							>
								<span className="min-w-0">
									<span className="block truncate">{entry.name}</span>
									<span className="block truncate text-secondary-font-color text-sm italic">
										{entry.organism}
									</span>
								</span>
								<span className="text-secondary-font-color whitespace-nowrap">
									{entry.sequence.length} aa · {entry.accession}
								</span>
							</button>
							<a
								href={uniprotEntryUrl(entry)}
								target="_blank"
								rel="noreferrer"
								aria-label={`Open ${entry.accession} on UniProt`}
								className="rounded px-2 flex items-center text-secondary-font-color hover:bg-line/10 underline text-sm"
							>
								View
							</a>
						</li>
					))}
					{search.query === "" && (
						<li className="text-secondary-font-color px-2 py-4 text-center">
							Search reviewed UniProtKB entries by name, gene or organism, or paste an accession.
						</li>
					)}
					{search.loading && (
						<li className="text-secondary-font-color px-2 py-4 text-center">Searching UniProt...</li>
					)}
					{search.error !== "" && (
						<li role="alert" className="text-red-600 px-2 py-4 text-center">
							{search.error}
						</li>
					)}
					{search.query !== "" && !search.loading && search.error === "" && search.results.length === 0 && (
						<li className="text-secondary-font-color px-2 py-4 text-center">
							No UniProt entries match “{search.query}”.
						</li>
					)}
				</ul>
				<p className="text-secondary-font-color text-xs">
					Data from UniProt, licensed under CC BY 4.0.
				</p>
			</div>
		</dialog>
	);
}

function ServerDialog({ p }: { p: Predictor }) {
	const [link, setLink] = useState("");
	const [tab, setTab] = useState<"server" | "history">("server");
	const [modalRef, onBackdropClick] = useModal(p.serverOpen, () => p.setServerOpen(false));
	const { server } = p;
	const busy = p.serverBusy || server.checking;

	return (
		<dialog
			ref={modalRef}
			onClick={onBackdropClick}
			className="m-auto w-[min(48rem,calc(100vw-2rem))] max-h-[85vh] border-2 border-line rounded-2xl bg-background text-font-color p-0 backdrop:bg-black/70"
		>
			<div className="flex flex-col max-h-[85vh] p-3 gap-3">
				<div className="flex flex-row justify-between items-center gap-2">
					<div className="flex flex-row items-center gap-2">
						<h2 className="text-xl font-bold">My Fold Server &amp; History</h2>
					</div>
					<button
						onClick={() => p.setServerOpen(false)}
						aria-label="Close"
						className="rounded p-1 hover:bg-line/10 cursor-pointer"
					>
						<CrossIcon />
					</button>
				</div>

				<div className="flex flex-row gap-2 border-b border-line/30 pb-2 text-sm">
					<button
						type="button"
						onClick={() => setTab("server")}
						className={`${button} ${tab === "server" ? "!bg-line !text-background font-bold" : ""}`}
					>
						Fold Server ({server.jobs.length})
					</button>
					<button
						type="button"
						onClick={() => setTab("history")}
						className={`${button} ${tab === "history" ? "!bg-line !text-background font-bold" : ""}`}
					>
						Browser Run History ({p.history.length})
					</button>
				</div>

				{tab === "server" && (
					<>
						{server.orgServers.length > 0 && (
							<label className="flex flex-row items-center gap-2 text-sm">
								<span className="text-secondary-font-color whitespace-nowrap">Organization server</span>
								<select
									value={server.orgServer?.id ?? ""}
									onChange={(event) => event.target.value && server.selectOrgServer(event.target.value)}
									className={`${control} flex-1 min-w-0`}
								>
									<option value="">Choose a server...</option>
									{server.orgServers.map((item) => (
										<option key={item.id} value={item.id}>
											{item.name}
										</option>
									))}
								</select>
							</label>
						)}
						{server.connection === null ? (
							<form
								className="flex flex-col gap-2"
								onSubmit={async (event) => {
									event.preventDefault();
									if (await server.connect(link)) setLink("");
								}}
							>
								<p className="text-secondary-font-color text-sm">
									Run <code className="text-font-color">fold-server start</code> on a computer you own, then paste
									the link it prints. Jobs too big for NVIDIA&apos;s API (or all jobs in Private mode) run there.{" "}
									{server.signedIn ? (
										<>
											Organization admins can add servers for everyone in{" "}
											<Link href="/settings" className="underline">
												Settings
											</Link>
											.{" "}
										</>
									) : (
										"Sign in and join an organization to get its servers without a link. "
									)}
									<a href={SERVER_GUIDE_URL} target="_blank" rel="noreferrer" className="underline">
										Setup guide
									</a>
								</p>
								<div className="flex flex-row gap-2">
									<input
										type="url"
										data-autofocus
										aria-label="Server link"
										value={link}
										onChange={(event) => setLink(event.target.value)}
										placeholder="http://localhost:8765/#token=..."
										className={`${control} flex-1 min-w-0`}
									/>
									<button type="submit" disabled={busy || link.trim() === ""} className={button}>
										{server.checking ? "Connecting..." : "Connect"}
									</button>
								</div>
							</form>
						) : (
							<div className="flex flex-row flex-wrap items-center gap-2 text-sm">
								<span className={`w-2 h-2 rounded-full ${server.info ? "bg-green-400" : "bg-red-400"}`} aria-hidden />
								<span className="text-secondary-font-color min-w-0 truncate flex-1">
									{server.info
										? `${server.orgServer?.name ?? server.connection.url} · ${server.info.queued} queued, ${server.info.running} running${server.info.workers ? ` (${server.info.workers}w)` : ""}${server.info.user ? ` · ${server.info.user}` : ""}`
										: `${server.orgServer?.name ?? server.connection.url} · not reachable`}
								</span>
								<button onClick={() => server.refresh()} disabled={busy} className={button}>
									Refresh
								</button>
								<button onClick={p.queueCurrent} disabled={busy || p.inputs.length === 0} className={button}>
									Queue chains
								</button>
								{server.jobs.length > 0 && (
									<button onClick={p.exportServerJobsCsv} className={button}>
										Export CSV
									</button>
								)}
								<button onClick={server.disconnect} className={button}>
									Disconnect
								</button>
							</div>
						)}

						{server.status && (
							<p role="alert" className="text-red-400 text-sm [overflow-wrap:anywhere]">
								{server.status}
							</p>
						)}

						{server.connection !== null && (
							<ul className="overflow-y-auto flex flex-col gap-1 pr-1">
								{server.jobs.length === 0 && (
									<li className="text-secondary-font-color px-2 py-6 text-center">
										No jobs yet. Queue current chains or start a batch screen.
									</li>
								)}
								{server.jobs.map((job) => (
									<li key={job.id} className="flex flex-col gap-1 rounded border border-line/30 px-2 py-1.5">
										<div className="flex flex-row flex-wrap items-center gap-2">
											<span className="font-bold min-w-0 truncate flex-1">
												{job.name}
												{job.owner ? (
													<span className="ml-2 text-xs font-normal text-secondary-font-color">
														by {job.owner}
													</span>
												) : null}
											</span>
											<span
												className={`text-sm ${job.status === "failed" ? "text-red-400" : job.status === "done" ? "text-green-400" : "text-secondary-font-color"}`}
											>
												{describeJob(job)}
											</span>
										</div>
										<div className="flex flex-row flex-wrap items-center gap-2 text-sm">
											<span className="text-secondary-font-color flex-1 text-xs">
												{job.chains.length} entit{job.chains.length === 1 ? "y" : "ies"}, {jobResidues(job)} residues
												{job.summary?.meanPlddt !== undefined ? ` · pLDDT ${job.summary.meanPlddt.toFixed(1)}` : ""}
												{job.summary?.ptm !== undefined ? ` · pTM ${job.summary.ptm.toFixed(2)}` : ""}
												{job.summary?.iptm !== undefined ? ` · ipTM ${job.summary.iptm.toFixed(2)}` : ""}
												{" · "}
												{new Date(job.createdAt).toLocaleString()}
											</span>
											{job.status === "done" && (
												<button onClick={() => p.openJob(job)} disabled={busy} className={button}>
													Open
												</button>
											)}
											{(job.status === "queued" || job.status === "running") && (
												<button onClick={() => p.cancelServerJob(job)} disabled={busy} className={button}>
													Cancel
												</button>
											)}
											{(job.status === "failed" || job.status === "cancelled") && (
												<button onClick={() => p.retryServerJob(job)} disabled={busy} className={button}>
													Retry
												</button>
											)}
											{job.status !== "done" && job.status !== "running" && (
												<button onClick={() => p.editJob(job)} disabled={busy || p.loading} className={button}>
													Edit
												</button>
											)}
											<button onClick={() => p.removeJob(job)} disabled={busy} className={button}>
												Delete
											</button>
										</div>
										{job.error && (
											<p className="text-xs text-red-400 max-h-24 overflow-y-auto [overflow-wrap:anywhere]">
												{job.error}
											</p>
										)}
									</li>
								))}
							</ul>
						)}
					</>
				)}

				{tab === "history" && (
					<ul className="overflow-y-auto flex flex-col gap-1 pr-1">
						{p.history.length === 0 && (
							<li className="text-secondary-font-color px-2 py-6 text-center">
								No local browser runs yet. Completed cloud predictions are automatically saved here.
							</li>
						)}
						{p.history.map((rec) => (
							<li key={rec.id} className="flex flex-row flex-wrap items-center gap-2 rounded border border-line/30 px-2 py-1.5 text-sm">
								<div className="flex-1 min-w-0">
									<p className="font-bold truncate">{rec.name}</p>
									<p className="text-xs text-secondary-font-color">
										{MODEL_LABELS[rec.provenance.model]} · {rec.chains} chains, {rec.residues} residues
										{rec.summary?.meanPlddt !== undefined ? ` · pLDDT ${rec.summary.meanPlddt.toFixed(1)}` : ""}
										{rec.summary?.ptm !== undefined ? ` · pTM ${rec.summary.ptm.toFixed(2)}` : ""}
										{" · "}
										{new Date(rec.provenance.timestamp).toLocaleString()}
									</p>
								</div>
								<button onClick={() => p.openHistoryRun(rec)} className={button}>
									Open
								</button>
								{p.structure && (
									<button
										onClick={() => {
											const m = rec.models[0];
											if (m) {
												p.alignAgainstStructure({ label: rec.name, text: m.text, format: m.format });
												p.setServerOpen(false);
											}
										}}
										className={button}
									>
										Align
									</button>
								)}
								<button onClick={() => p.removeHistoryRun(rec.id)} className={button}>
									Delete
								</button>
							</li>
						))}
					</ul>
				)}
			</div>
		</dialog>
	);
}

export function ModernView({ p }: { p: Predictor }) {
	const { setTheme } = useTheme();
	const [expandedChain, setExpandedChain] = useState<number | null>(null);

	return (
		<main className="flex flex-col md:flex-row md:h-dvh">
			<aside className="md:w-1/3 md:min-w-80 md:max-w-xl flex flex-col border-t-2 md:border-r-2 border-line rounded-tr-2xl md:min-h-0 order-2 md:order-1">
				<div className="flex flex-row items-baseline justify-between gap-2 px-3 pt-2">
					<h1 className="text-xl font-bold">Proteins, DNA, RNA &amp; Ligands</h1>
					{p.inputs.length > 0 && (
						<button
							onClick={p.clearChains}
							disabled={p.loading}
							className="text-secondary-font-color underline hover:text-font-color disabled:opacity-40 cursor-pointer text-sm"
						>
							Clear all
						</button>
					)}
				</div>
				<p className="px-3 text-secondary-font-color text-sm">
					{p.inputs.length === 0
						? "No chains yet."
						: `${p.totalChains} chain${p.totalChains === 1 ? "" : "s"}, ${p.totalResidues} residues`}
					{p.localOnly && (
						<span className="ml-2 text-emerald-400 font-semibold">· Private / Local-only</span>
					)}
				</p>

				<ol className="flex flex-col gap-2 px-3 py-2 md:flex-1 md:overflow-y-auto">
					{p.inputs.length === 0 && (
						<li className="text-[#5a5a5a] text-center my-auto py-8 text-sm">
							Paste a sequence or FASTA below, search UniProt, or open Advanced / I/O to load from PDB or Boltz YAML.
						</li>
					)}
					{p.inputs.map((input, index) => {
						const bad = invalidResidues(input.type, input.sequence, input.ligandFormat);
						const isExpanded = expandedChain === index;
						const badges: string[] = [];
						if ((input.copies ?? 1) > 1) badges.push(`×${input.copies}`);
						if (input.cyclic) badges.push("cyclic");
						if (input.type === "ligand") badges.push((input.ligandFormat ?? "smiles").toUpperCase());
						if (input.predictAffinity) badges.push("affinity");
						if (input.modifications?.length) badges.push(`${input.modifications.length} PTM`);
						if (input.customMsa) badges.push("MSA");

						return (
							<li key={index} className="flex flex-col gap-1">
								<div className="flex flex-row gap-1.5 items-center">
									<span
										className="w-7 h-7 shrink-0 rounded-full border border-line flex items-center justify-center font-bold text-sm"
										title={`Chain ${input.id}`}
									>
										{input.id}
									</span>
									<TypeSelect
										label={`Chain ${input.id} type`}
										value={input.type}
										disabled={p.loading}
										onChange={(type) => p.updateChain(index, { type })}
									/>
									<input
										aria-label={`Chain ${input.id} sequence`}
										type="text"
										value={input.sequence}
										disabled={p.loading}
										onChange={(event) =>
											p.updateChain(index, { sequence: event.target.value })
										}
										className={`${control} w-full min-w-0 font-mono text-sm ${bad.length > 0 ? "border-red-400" : ""}`}
									/>
									<button
										type="button"
										onClick={() => setExpandedChain(isExpanded ? null : index)}
										disabled={p.loading}
										className={`${button} text-xs px-1.5`}
										title="Stoichiometry, cyclic, PTMs, custom MSA, ligand options"
									>
										{isExpanded ? "Hide" : "Opts"}
									</button>
									<button
										onClick={() => p.removeChain(index)}
										disabled={p.loading}
										aria-label={`Remove chain ${input.id}`}
										className={`${button} p-1`}
									>
										<CrossIcon />
									</button>
								</div>
								<p className="text-xs text-secondary-font-color pl-9 flex flex-row flex-wrap gap-1.5">
									<span>
										{input.sequence.length} {MOLECULE_UNITS[input.type]}
									</span>
									{badges.map((b) => (
										<span key={b} className="rounded bg-line/15 px-1 text-font-color">
											{b}
										</span>
									))}
									{bad.length > 0 && (
										<span className="text-red-400">
											· not valid {moleculeName(input.type)}: {bad.join(" ")}
										</span>
									)}
								</p>
								{isExpanded && <ChainDetails input={input} index={index} p={p} />}
							</li>
						);
					})}
				</ol>

				<div className="flex flex-col gap-2 px-3 pb-3 pt-2 border-t border-line/25">
					{p.editingJob && (
						<div className="flex flex-row items-center gap-2 border border-line/60 rounded px-2 py-1 text-sm">
							<span className="flex-1 min-w-0">
								Editing queued job <b>{p.editingJob.name}</b>. Change the chains, then press Save Job.
							</span>
							<button
								onClick={p.cancelEdit}
								className="underline text-secondary-font-color hover:text-font-color cursor-pointer"
							>
								Cancel
							</button>
						</div>
					)}
					{p.notice && (
						<div role="status" className="flex flex-row items-start gap-2 border border-green-400/60 rounded px-2 py-1 text-sm">
							<p className="flex-1 min-w-0 [overflow-wrap:anywhere]">{p.notice}</p>
							<button
								onClick={() => p.setNotice("")}
								aria-label="Dismiss"
								className="rounded hover:bg-line/10 cursor-pointer"
							>
								<CrossIcon />
							</button>
						</div>
					)}
					{p.error && (
						<p
							role="alert"
							className="text-red-400 border border-red-400/60 rounded px-2 py-1 text-sm max-h-40 overflow-y-auto [overflow-wrap:anywhere]"
						>
							{p.error}
						</p>
					)}
					<form
						className="flex flex-row gap-1.5"
						onSubmit={(event) => {
							event.preventDefault();
							p.addDraft();
						}}
					>
						<TypeSelect
							label="New chain type"
							value={p.draft.type}
							disabled={p.loading}
							onChange={(type) => p.setDraft({ ...p.draft, type })}
						/>
						{p.draft.type === "ligand" && (
							<select
								aria-label="New ligand format"
								value={p.draft.ligandFormat}
								disabled={p.loading}
								onChange={(e) =>
									p.setDraft({ ...p.draft, ligandFormat: e.target.value as LigandFormat })
								}
								className={`${control} w-22 shrink-0 text-sm`}
							>
								<option value="smiles">SMILES</option>
								<option value="ccd">CCD</option>
							</select>
						)}
						<input
							aria-label="New chain sequence"
							type="text"
							value={p.draft.sequence}
							disabled={p.loading}
							onChange={(event) =>
								p.setDraft({ ...p.draft, sequence: event.target.value })
							}
							placeholder={
								p.draft.type === "ligand" && p.draft.ligandFormat === "ccd"
									? "ATP, ZN, HEM..."
									: SEQUENCE_PLACEHOLDERS[p.draft.type]
							}
							className={`${control} w-full min-w-0 font-mono text-sm ${p.draftInvalid.length > 0 ? "border-red-400" : ""}`}
						/>
						<button
							type="submit"
							disabled={
								p.loading || p.draft.sequence.trim() === "" || p.draftInvalid.length > 0
							}
							aria-label="Add chain"
							className={`${button} p-1`}
						>
							<PlusIcon />
						</button>
					</form>
					{p.draftInvalid.length > 0 && (
						<p className="text-xs text-red-400">
							Not valid {moleculeName(p.draft.type)}: {p.draftInvalid.join(" ")}
						</p>
					)}

					<div className="flex flex-row flex-wrap items-center gap-2 text-sm">
						<select
							aria-label="Prediction model"
							value={p.model}
							disabled={p.loading}
							onChange={(event) => p.setModel(event.target.value as Model)}
							className={`${control} flex-1 min-w-28 text-font-color`}
						>
							{Object.entries(MODEL_LABELS).map(([value, label]) => (
								<option key={value} value={value}>
									{label}
								</option>
							))}
						</select>
						<label
							className="flex flex-row items-center gap-1.5 text-xs cursor-pointer"
							title="Never send sequences to NVIDIA cloud; queue exclusively on your connected fold-server"
						>
							<input
								type="checkbox"
								checked={p.localOnly}
								onChange={(e) => p.setLocalOnly(e.target.checked)}
								className="accent-line"
							/>
							Local-only
						</label>
					</div>

					{p.isSingleSequenceWarning && p.inputs.length > 0 && (
						<div className="flex flex-row items-center justify-between gap-2 text-xs text-amber-300/90 border border-amber-400/30 rounded px-2 py-1">
							<span>Single-sequence mode (no MSA).</span>
							<button
								type="button"
								onClick={() => p.setOptions((prev) => ({ ...prev, msaMode: "server" }))}
								className="underline hover:text-amber-200 cursor-pointer whitespace-nowrap"
							>
								Enable MMseqs2 MSA
							</button>
						</div>
					)}

					<div className="flex flex-row flex-wrap gap-1.5 text-sm">
						<button
							onClick={() => p.setSearchOpen(true)}
							disabled={p.loading}
							className={`${button} flex-1`}
						>
							UniProt
						</button>
						<button
							onClick={() => p.setAdvancedOpen(true)}
							disabled={p.loading}
							className={`${button} flex-1`}
						>
							Advanced / I/O
						</button>
						<button
							onClick={() => p.setBatchOpen(true)}
							disabled={p.loading}
							className={`${button} flex-1`}
						>
							Batch
						</button>
						<button
							onClick={() => p.setServerOpen(true)}
							disabled={p.loading}
							className={`${button} flex-1`}
						>
							Server
							{p.server.info && p.server.info.queued + p.server.info.running > 0
								? ` (${p.server.info.queued + p.server.info.running})`
								: ""}
						</button>
					</div>

					<button
						onClick={p.editingJob ? p.saveJob : p.predict}
						disabled={p.loading || p.serverBusy || p.inputs.length === 0}
						className="w-full rounded px-2 py-1.5 bg-line text-background font-bold hover:bg-line/85 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
					>
						{p.editingJob
							? "Save Job"
							: p.loading
								? "Predicting..."
								: p.localOnly
									? "Queue on Local Server"
									: "Predict & Render"}
					</button>
				</div>
			</aside>

			<section className="flex-1 flex flex-col min-w-0 order-1 md:order-2">
				<div className="relative h-[55vh] md:h-auto md:flex-1 md:min-h-0">
					{p.structure !== null && (
						<MoleculeViewer
							structure={p.structure}
							background={VIEWER_BACKGROUND.modern}
							viewerStyle={p.viewerStyle}
							hiddenChains={p.hiddenChains}
							highlight={p.highlight}
							overlay={p.overlay}
							measureMode={p.measureMode}
							measurements={p.measurements}
							onSelectResidue={p.setHighlight}
							onAddMeasurement={p.addMeasurement}
							onViewer={p.onViewer}
							className="absolute inset-0"
						/>
					)}
					{p.structure === null && !p.loading && (
						<div className="absolute inset-0 flex flex-col items-center justify-center text-[#3d3d3d] gap-1 text-center px-4">
							<p className="text-2xl">Protein Will Appear Here.</p>
							<p>
								Add chains <span className="md:hidden">below</span>
								<span className="hidden md:inline">on the left</span>, then press Predict &amp; Render.
							</p>
						</div>
					)}
					{p.loading && (
						<div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/70">
							<div className="w-10 h-10 rounded-full border-4 border-line/20 border-t-line animate-spin" />
							<p className="text-secondary-font-color">
								Folding {p.totalChains === 1 ? "1 chain" : `${p.totalChains} chains`} with{" "}
								{MODEL_LABELS[p.model]}
								{p.options.msaMode === "server" ? " + MMseqs2 MSA" : ""}, this can take a few minutes...
							</p>
							<button type="button" onClick={p.cancelCloudPrediction} className={button}>
								Cancel
							</button>
						</div>
					)}
					{p.lastRun && !p.loading && p.structure !== null && (
						<p className="absolute top-2 right-3 text-xs text-secondary-font-color pointer-events-none">
							{MODEL_LABELS[p.lastRun.model]}, {(p.lastRun.durationMs / 1000).toFixed(1)} s
						</p>
					)}
				</div>

				<ConfidencePanel p={p} variant="modern" />

				<div className="flex flex-col gap-2 border-t-2 md:border-r-2 border-line bg-background p-2 rounded-tr-2xl">
					<div className="flex flex-row flex-wrap gap-2 items-center text-sm">
						<select
							aria-label="Representation"
							value={p.viewerStyle.representation}
							onChange={(event) =>
								p.setViewerStyle({
									...p.viewerStyle,
									representation: event.target.value as Representation,
								})
							}
							className={control}
						>
							{Object.entries(REPRESENTATION_LABELS).map(([value, label]) => (
								<option key={value} value={value}>
									{label}
								</option>
							))}
						</select>
						<select
							aria-label="Colour"
							value={p.viewerStyle.color}
							onChange={(event) =>
								p.setViewerStyle({
									...p.viewerStyle,
									color: event.target.value as ColorScheme,
								})
							}
							className={control}
						>
							{Object.entries(COLOR_LABELS).map(([value, label]) => (
								<option key={value} value={value}>
									{label}
								</option>
							))}
						</select>
						<label className="flex flex-row items-center gap-1 cursor-pointer">
							<input
								type="checkbox"
								checked={p.viewerStyle.surface}
								onChange={(event) =>
									p.setViewerStyle({ ...p.viewerStyle, surface: event.target.checked })
								}
								className="accent-line"
							/>
							Surface
						</label>
						<label className="flex flex-row items-center gap-1 cursor-pointer">
							<input
								type="checkbox"
								checked={p.viewerStyle.spin}
								onChange={(event) =>
									p.setViewerStyle({ ...p.viewerStyle, spin: event.target.checked })
								}
								className="accent-line"
							/>
							Spin
						</label>
						<button
							type="button"
							disabled={p.structure === null}
							onClick={() => p.setMeasureMode(!p.measureMode)}
							className={`${button} ${p.measureMode ? "!bg-amber-400 !text-black font-bold" : ""}`}
						>
							{p.measureMode ? "Measuring Å" : "Measure Å"}
						</button>
						<button
							onClick={() => setTheme("win98")}
							className="ml-auto underline px-1 whitespace-nowrap text-secondary-font-color hover:text-font-color cursor-pointer"
							title="Switch to the Windows 98 look"
						>
							Win 98
						</button>
					</div>
					<div className="flex flex-row flex-wrap gap-2 items-center text-sm">
						<input
							aria-label="File name"
							type="text"
							value={p.name}
							onChange={(event) => p.setName(event.target.value)}
							placeholder="protein"
							className={`${control} flex-1 min-w-20`}
						/>
						<button onClick={p.downloadPng} disabled={!p.hasViewer} className={button}>
							PNG
						</button>
						<button
							onClick={p.downloadStructure}
							disabled={p.structure === null}
							className={button}
						>
							{p.structureExtension.toUpperCase()}
						</button>
						<button
							onClick={p.downloadBundle}
							disabled={p.models.length === 0}
							className={button}
							title="Download reproducible ZIP bundle (all models, confidence JSON, PAE, YAML, provenance)"
						>
							ZIP Bundle
						</button>
						<Link href="/credits" className="underline px-1 whitespace-nowrap">
							Credits
						</Link>
						<AccountLinks linkClassName="underline px-1 whitespace-nowrap cursor-pointer" />
					</div>
				</div>
			</section>

			<UniprotDialog p={p} />
			<ServerDialog p={p} />
			<AdvancedDialog p={p} variant="modern" />
			<BatchDialog p={p} variant="modern" />
		</main>
	);
}
