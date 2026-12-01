"use client";

import { useClerk } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AdvancedDialog } from "./advanced-dialog";
import { BatchDialog } from "./batch-dialog";
import { ConfidencePanel } from "./confidence-panel";
import { MoleculeViewer } from "./molecule-viewer";
import { useTheme } from "./theme";
import { useModal } from "./use-modal";
import { MODEL_LABELS, Predictor } from "./use-predictor";
import { useUniprotSearch } from "./use-uniprot-search";
import {
	ErrorIcon,
	HelixIcon,
	InfoIcon,
	Menu,
	MenuBar,
	MenuItem,
	TitleBar,
} from "./win98";
import { Model } from "@/utils/actions";
import { MOLECULE_LABELS, SEQUENCE_PLACEHOLDERS, invalidResidues, moleculeName } from "@/utils/chains";
import { Job, SERVER_GUIDE_URL, describeJob, jobResidues } from "@/utils/fold-server-api";
import { VIEWER_BACKGROUND } from "@/utils/theme";
import { LigandFormat, MoleculeType } from "@/utils/types";
import { UniprotEntry } from "@/utils/uniprot";
import {
	COLOR_LABELS,
	ColorScheme,
	REPRESENTATION_LABELS,
	Representation,
} from "@/utils/viewer-style";

const APP_TITLE = "Genetic Fold Predictor";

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
			className="w98-field w-20 shrink-0"
		>
			{(Object.entries(MOLECULE_LABELS) as [MoleculeType, string][]).map(([val, lbl]) => (
				<option key={val} value={val}>
					{lbl}
				</option>
			))}
		</select>
	);
}

function DialogWindow({
	title,
	open,
	onClose,
	children,
	width,
	locked,
}: {
	title: string;
	open: boolean;
	onClose: () => void;
	children: React.ReactNode;
	width: string;
	locked?: boolean;
}) {
	const [modalRef] = useModal(open, onClose);
	return (
		<dialog
			ref={modalRef}
			className="w98-dialog"
			onCancel={(event) => {
				if (locked) event.preventDefault();
			}}
		>
			<div className="w98-window" style={{ width }}>
				<TitleBar title={title} onClose={locked ? undefined : onClose} />
				<div className="p-2">{children}</div>
			</div>
		</dialog>
	);
}

function UniprotDialog({ p }: { p: Predictor }) {
	const [text, setText] = useState("");
	const [selected, setSelected] = useState<UniprotEntry | null>(null);
	const search = useUniprotSearch(text);
	const close = () => p.setSearchOpen(false);
	const chosen = selected && search.results.some((entry) => entry.accession === selected.accession) ? selected : null;
	let status = `${search.results.length} entr${search.results.length === 1 ? "y" : "ies"} - Data: UniProt (CC BY 4.0)`;
	if (search.query === "") status = "Type a protein name, gene or accession.";
	else if (search.loading) status = "Searching UniProt...";
	else if (search.error !== "") status = search.error;
	else if (chosen) status = chosen.organism !== "" ? `${chosen.organism} - ${chosen.accession}` : chosen.accession;

	return (
		<DialogWindow title="Search UniProt" open={p.searchOpen} onClose={close} width="min(560px, calc(100vw - 16px))">
			<div className="flex flex-col gap-2">
				<label className="flex flex-row items-center gap-2">
					<span>
						<u>F</u>ind:
					</span>
					<input
						type="text"
						data-autofocus
						value={text}
						onChange={(event) => setText(event.target.value)}
						placeholder="insulin human, P01308"
						className="w98-field flex-1"
					/>
				</label>
				<div className="w98-sunken bg-white">
					<div className="grid grid-cols-[1fr_9.5rem_4.5rem] bg-[var(--w98-face)]">
						<span className="w98-btn !min-w-0 !px-1 text-left">Name</span>
						<span className="w98-btn !min-w-0 !px-1 text-left">Organism</span>
						<span className="w98-btn !min-w-0 !px-1 text-left">Size</span>
					</div>
					<ul role="listbox" aria-label="UniProt entries" aria-busy={search.loading} className="h-64 overflow-y-auto">
						{search.results.map((entry) => {
							const isSelected = chosen?.accession === entry.accession;
							return (
								<li key={entry.accession} role="option" aria-selected={isSelected}>
									<button
										className={`w98-list-item w-full grid grid-cols-[1fr_9.5rem_4.5rem] ${isSelected ? "!bg-[var(--w98-select)] !text-white" : ""}`}
										onClick={() => setSelected(entry)}
										onDoubleClick={() => p.addUniprotEntry(entry)}
									>
										<span className="truncate pr-2">{entry.name}</span>
										<span className="truncate pr-2">{entry.organism}</span>
										<span className="truncate">{entry.sequence.length} aa</span>
									</button>
								</li>
							);
						})}
						{search.query !== "" && !search.loading && search.error === "" && search.results.length === 0 && (
							<li className="p-2 text-[var(--w98-shadow)]">No entries match.</li>
						)}
					</ul>
				</div>
				<p className="text-[var(--w98-shadow)] min-h-4 truncate" role={search.error !== "" ? "alert" : undefined}>
					{status}
				</p>
				<div className="flex flex-row justify-end gap-2">
					<button className="w98-btn w98-btn-default" disabled={chosen === null} onClick={() => chosen && p.addUniprotEntry(chosen)}>
						OK
					</button>
					<button className="w98-btn" onClick={close}>
						Cancel
					</button>
				</div>
			</div>
		</DialogWindow>
	);
}

function AboutDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
	return (
		<DialogWindow title={`About ${APP_TITLE}`} open={open} onClose={onClose} width="min(380px, calc(100vw - 16px))">
			<div className="flex flex-row gap-3 p-2">
				<HelixIcon size={32} />
				<div className="flex flex-col gap-2">
					<p className="font-bold">{APP_TITLE}</p>
					<p>Version 98.2 (Scientific Edition)</p>
					<p>Copyright (C) Mooshay105. Licensed under the GNU GPL 3.0.</p>
					<hr className="border-t border-[var(--w98-shadow)] border-b-white" />
					<p>Structure prediction: Boltz-2 and OpenFold3 via NVIDIA BioNeMo or local fold-server.</p>
					<p>Molecular graphics: 3Dmol.js.</p>
				</div>
			</div>
			<div className="flex flex-row justify-end gap-2 pt-2">
				<Link href="/credits" className="w98-btn inline-flex items-center justify-center">
					Credits...
				</Link>
				<button className="w98-btn w98-btn-default" onClick={onClose}>
					OK
				</button>
			</div>
		</DialogWindow>
	);
}

function ErrorDialog({ p }: { p: Predictor }) {
	const close = () => p.setError("");
	return (
		<DialogWindow title={APP_TITLE} open={p.error !== ""} onClose={close} width="min(400px, calc(100vw - 16px))">
			<div className="flex flex-row gap-4 items-start p-2">
				<ErrorIcon />
				<p className="pt-1 min-w-0 max-h-60 overflow-y-auto [overflow-wrap:anywhere]">{p.error}</p>
			</div>
			<div className="flex justify-center pt-2">
				<button className="w98-btn w98-btn-default" onClick={close} data-autofocus>
					OK
				</button>
			</div>
		</DialogWindow>
	);
}

function NoticeDialog({ p }: { p: Predictor }) {
	const close = () => p.setNotice("");
	return (
		<DialogWindow title={APP_TITLE} open={p.notice !== "" && p.error === ""} onClose={close} width="min(400px, calc(100vw - 16px))">
			<div className="flex flex-row gap-4 items-start p-2">
				<InfoIcon />
				<p className="pt-1 min-w-0 max-h-60 overflow-y-auto [overflow-wrap:anywhere]">{p.notice}</p>
			</div>
			<div className="flex justify-center gap-2 pt-2">
				<button className="w98-btn w98-btn-default" onClick={close} data-autofocus>
					OK
				</button>
				<button
					className="w98-btn"
					onClick={() => {
						close();
						p.setServerOpen(true);
					}}
				>
					My Server...
				</button>
			</div>
		</DialogWindow>
	);
}

function ServerDialog({ p }: { p: Predictor }) {
	const [link, setLink] = useState("");
	const [tab, setTab] = useState<"server" | "history">("server");
	const [selectedId, setSelectedId] = useState<string | null>(null);
	const { server } = p;
	const busy = p.serverBusy || server.checking;
	const selected: Job | undefined = server.jobs.find((job) => job.id === selectedId);
	const close = () => p.setServerOpen(false);
	const columns = "grid grid-cols-[1fr_9rem_5rem] gap-2";

	return (
		<DialogWindow title="My Fold Server & Run History" open={p.serverOpen} onClose={close} width="min(600px, calc(100vw - 16px))">
			<div className="flex flex-col gap-2">
				<div className="flex flex-row gap-1">
					<button className={`w98-btn ${tab === "server" ? "!font-bold" : ""}`} onClick={() => setTab("server")}>
						Fold Server ({server.jobs.length})
					</button>
					<button className={`w98-btn ${tab === "history" ? "!font-bold" : ""}`} onClick={() => setTab("history")}>
						Browser History ({p.history.length})
					</button>
				</div>

				{tab === "server" && (
					<>
						{server.orgServers.length > 0 && (
							<label className="flex flex-row items-center gap-2">
								<span className="whitespace-nowrap">Organization server:</span>
								<select
									value={server.orgServer?.id ?? ""}
									onChange={(event) => event.target.value && server.selectOrgServer(event.target.value)}
									className="w98-field flex-1 min-w-0"
								>
									<option value="">(choose a server)</option>
									{server.orgServers.map((item) => (
										<option key={item.id} value={item.id}>
											{item.name}
										</option>
									))}
								</select>
							</label>
						)}
						{server.connection === null ? (
							<fieldset className="w98-groupbox flex flex-col gap-2">
								<legend>Connect</legend>
								<p>
									Run <span className="font-mono">fold-server start</span> on a computer you own, then paste the link it prints.{" "}
									{server.signedIn
										? "Organization admins can add servers for everyone under Server, Account Settings. "
										: "Sign in and join an organization to get its servers without a link. "}
									<a href={SERVER_GUIDE_URL} target="_blank" rel="noreferrer" className="underline text-[#0000c0]">
										Setup guide
									</a>
								</p>
								<form
									className="flex flex-row gap-1"
									onSubmit={async (event) => {
										event.preventDefault();
										if (await server.connect(link)) setLink("");
									}}
								>
									<input
										type="url"
										data-autofocus
										aria-label="Server link"
										value={link}
										onChange={(event) => setLink(event.target.value)}
										placeholder="http://localhost:8765/#token=..."
										className="w98-field flex-1 min-w-0"
									/>
									<button type="submit" className="w98-btn w98-btn-default" disabled={busy || link.trim() === ""}>
										{server.checking ? "Wait..." : "Connect"}
									</button>
								</form>
							</fieldset>
						) : (
							<>
								<p className="truncate">
									{server.info
										? `Connected to ${server.orgServer?.name ?? server.connection.url}: ${server.info.queued} queued, ${server.info.running} running${server.info.workers ? ` (${server.info.workers}w)` : ""}.`
										: `${server.orgServer?.name ?? server.connection.url} is not reachable.`}
								</p>
								<div className="w98-sunken bg-white">
									<div className={`${columns} bg-[var(--w98-face)]`}>
										<span className="w98-btn !min-w-0 !px-1 text-left">Name</span>
										<span className="w98-btn !min-w-0 !px-1 text-left">Status</span>
										<span className="w98-btn !min-w-0 !px-1 text-left">Residues</span>
									</div>
									<ul role="listbox" aria-label="Jobs" className="h-52 overflow-y-auto">
										{server.jobs.map((job) => {
											const isSelected = job.id === selectedId;
											return (
												<li key={job.id} role="option" aria-selected={isSelected}>
													<button
														className={`w98-list-item w-full ${columns} ${isSelected ? "!bg-[var(--w98-select)] !text-white" : ""}`}
														onClick={() => setSelectedId(job.id)}
														onDoubleClick={() => (job.status === "done" ? p.openJob(job) : p.editJob(job))}
													>
														<span className="truncate">{job.name}</span>
														<span className={`truncate ${job.status === "failed" && !isSelected ? "text-[#a00000]" : ""}`}>{describeJob(job)}</span>
														<span className="text-right">{jobResidues(job)}</span>
													</button>
												</li>
											);
										})}
										{server.jobs.length === 0 && <li className="p-2 text-[var(--w98-shadow)]">No jobs yet.</li>}
									</ul>
								</div>
								<p className="min-h-4 max-h-16 overflow-y-auto [overflow-wrap:anywhere] text-[var(--w98-shadow)]">
									{selected?.error ??
										(selected
											? `Created ${new Date(selected.createdAt).toLocaleString()}${selected.owner ? ` by ${selected.owner}` : ""}, ${selected.chains.length} entities${selected.summary?.meanPlddt !== undefined ? `, pLDDT ${selected.summary.meanPlddt.toFixed(1)}` : ""}.`
											: "Select a job.")}
								</p>
								<div className="flex flex-row flex-wrap gap-1">
									<button className="w98-btn" disabled={busy || selected?.status !== "done"} onClick={() => selected && p.openJob(selected)}>
										Open
									</button>
									<button
										className="w98-btn"
										disabled={busy || !selected || (selected.status !== "queued" && selected.status !== "running")}
										onClick={() => selected && p.cancelServerJob(selected)}
									>
										Cancel
									</button>
									<button
										className="w98-btn"
										disabled={busy || !selected || (selected.status !== "failed" && selected.status !== "cancelled")}
										onClick={() => selected && p.retryServerJob(selected)}
									>
										Retry
									</button>
									<button
										className="w98-btn"
										disabled={busy || p.loading || !selected || selected.status === "done" || selected.status === "running"}
										onClick={() => selected && p.editJob(selected)}
									>
										Edit
									</button>
									<button className="w98-btn" disabled={busy || !selected} onClick={() => selected && p.removeJob(selected)}>
										Delete
									</button>
									<button className="w98-btn" disabled={busy} onClick={() => server.refresh()}>
										Refresh
									</button>
									<button className="w98-btn" disabled={busy || p.inputs.length === 0} onClick={p.queueCurrent}>
										Queue
									</button>
									<button className="w98-btn" disabled={server.jobs.length === 0} onClick={p.exportServerJobsCsv}>
										CSV
									</button>
									<button className="w98-btn ml-auto" onClick={server.disconnect}>
										Disconnect
									</button>
								</div>
							</>
						)}
						{server.status && <p className="text-[#a00000] [overflow-wrap:anywhere]">{server.status}</p>}
					</>
				)}

				{tab === "history" && (
					<div className="w98-sunken bg-white">
						<ul className="h-56 overflow-y-auto">
							{p.history.length === 0 && <li className="p-2 text-[var(--w98-shadow)]">No saved browser runs yet.</li>}
							{p.history.map((rec) => (
								<li key={rec.id} className="flex flex-row items-center gap-2 px-2 py-1 border-b border-[var(--w98-face)]">
									<span className="flex-1 truncate">
										<b>{rec.name}</b> ({MODEL_LABELS[rec.provenance.model]}, {rec.residues} res)
									</span>
									<button className="w98-btn !min-w-0" onClick={() => p.openHistoryRun(rec)}>
										Open
									</button>
									<button className="w98-btn !min-w-0" onClick={() => p.removeHistoryRun(rec.id)}>
										Del
									</button>
								</li>
							))}
						</ul>
					</div>
				)}

				<div className="flex flex-row justify-end">
					<button className="w98-btn" onClick={close}>
						Close
					</button>
				</div>
			</div>
		</DialogWindow>
	);
}

function ProgressDialog({ p }: { p: Predictor }) {
	return (
		<DialogWindow title="Predicting Structure" open={p.loading} onClose={() => {}} width="min(360px, calc(100vw - 16px))" locked>
			<div className="flex flex-row gap-3 items-start p-2">
				<InfoIcon />
				<div className="flex flex-col gap-1">
					<p>
						Folding {p.totalChains} chain{p.totalChains === 1 ? "" : "s"} ({p.totalResidues} residues) with {MODEL_LABELS[p.model]}...
					</p>
					<p className="text-[var(--w98-shadow)]">This may take a few minutes. Please do not turn off your computer.</p>
				</div>
			</div>
			<div className="w98-progress mx-2 mb-2">
				<span />
			</div>
			<div className="flex justify-center pb-1">
				<button className="w98-btn" onClick={p.cancelCloudPrediction}>
					Cancel
				</button>
			</div>
		</DialogWindow>
	);
}

export function Win98View({ p }: { p: Predictor }) {
	const { setTheme } = useTheme();
	const clerk = useClerk();
	const router = useRouter();
	const [aboutOpen, setAboutOpen] = useState(false);
	const exit = () => setTheme("modern");
	const style = p.viewerStyle;
	const busy = p.loading;

	const menus: Menu[] = [
		{
			label: "File",
			items: [
				{ label: "Search UniProt...", hint: "Ctrl+O", onSelect: () => p.setSearchOpen(true), disabled: busy },
				{ label: "Import / Export & PDB...", onSelect: () => p.setAdvancedOpen(true), disabled: busy },
				{ label: "Batch Screening...", onSelect: () => p.setBatchOpen(true), disabled: busy },
				{ separator: true },
				{ label: "Export Image (PNG)", onSelect: p.downloadPng, disabled: !p.hasViewer },
				{ label: `Export Structure (${p.structureExtension.toUpperCase()})`, onSelect: p.downloadStructure, disabled: p.structure === null },
				{ label: "Export Full Bundle (ZIP)", onSelect: p.downloadBundle, disabled: p.models.length === 0 },
				{ label: "Export Boltz YAML", onSelect: p.exportYaml, disabled: p.inputs.length === 0 },
				{ separator: true },
				{ label: "Exit", hint: "Alt+F4", onSelect: exit },
			],
		},
		{
			label: "Edit",
			items: [
				{ label: "Clear All Chains", onSelect: p.clearChains, disabled: busy || p.inputs.length === 0 },
			],
		},
		{
			label: "Display",
			items: [
				...(Object.entries(REPRESENTATION_LABELS) as [Representation, string][]).map(
					([value, label]): MenuItem => ({
						label,
						kind: "radio",
						checked: style.representation === value,
						onSelect: () => p.setViewerStyle({ ...style, representation: value }),
					}),
				),
				{ separator: true },
				...(Object.entries(COLOR_LABELS) as [ColorScheme, string][]).map(
					([value, label]): MenuItem => ({
						label: `Colour: ${label}`,
						kind: "radio",
						checked: style.color === value,
						onSelect: () => p.setViewerStyle({ ...style, color: value }),
					}),
				),
				{ separator: true },
				{ label: "Molecular Surface", kind: "check", checked: style.surface, onSelect: () => p.setViewerStyle({ ...style, surface: !style.surface }) },
				{ label: "Spin", kind: "check", checked: style.spin, onSelect: () => p.setViewerStyle({ ...style, spin: !style.spin }) },
				{ label: "Measure Distance (Å)", kind: "check", checked: p.measureMode, onSelect: () => p.setMeasureMode(!p.measureMode), disabled: p.structure === null },
			],
		},
		{
			label: "Run",
			items: [
				p.editingJob
					? { label: "Save Job", hint: "F5", onSelect: p.saveJob, disabled: busy || p.serverBusy || p.inputs.length === 0 }
					: { label: "Predict & Render", hint: "F5", onSelect: p.predict, disabled: busy || p.inputs.length === 0 },
				{ label: "Inference, MSA & Constraints...", onSelect: () => p.setAdvancedOpen(true), disabled: busy },
				{ label: "Private / Local-Only Mode", kind: "check", checked: p.localOnly, onSelect: () => p.setLocalOnly(!p.localOnly) },
				{ separator: true },
				...(Object.entries(MODEL_LABELS) as [Model, string][]).map(
					([value, label]): MenuItem => ({
						label: `Use ${label}`,
						kind: "radio",
						checked: p.model === value,
						disabled: busy,
						onSelect: () => p.setModel(value),
					}),
				),
			],
		},
		{
			label: "Server",
			items: [
				{ label: "My Server & History...", onSelect: () => p.setServerOpen(true) },
				{ label: "Queue Current Chains", onSelect: p.queueCurrent, disabled: busy || p.serverBusy || p.server.connection === null || p.inputs.length === 0 },
				{ label: "Export Jobs CSV", onSelect: p.exportServerJobsCsv, disabled: p.server.jobs.length === 0 },
				{ label: "Cancel Job Edit", onSelect: p.cancelEdit, disabled: p.editingJob === null },
				{ separator: true },
				p.server.signedIn
					? { label: "Account Settings...", onSelect: () => router.push("/settings") }
					: { label: "Sign In...", onSelect: () => clerk.openSignIn() },
			],
		},
		{
			label: "Help",
			items: [
				{ label: "Credits", onSelect: () => router.push("/credits") },
				{ separator: true },
				{ label: `About ${APP_TITLE}...`, onSelect: () => setAboutOpen(true) },
			],
		},
	];

	const shortcuts = useRef({ predict: () => {}, openSearch: () => {} });
	useEffect(() => {
		shortcuts.current = {
			predict: () => {
				if (busy || p.serverBusy || p.inputs.length === 0) return;
				if (p.editingJob) p.saveJob();
				else p.predict();
			},
			openSearch: () => {
				if (!busy) p.setSearchOpen(true);
			},
		};
	});
	useEffect(() => {
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "F5") {
				event.preventDefault();
				shortcuts.current.predict();
			}
			if (event.ctrlKey && event.key.toLowerCase() === "o") {
				event.preventDefault();
				shortcuts.current.openSearch();
			}
		};
		document.addEventListener("keydown", onKey);
		return () => document.removeEventListener("keydown", onKey);
	}, []);

	return (
		<div className="w98-window h-dvh flex flex-col overflow-hidden">
			<MenuBar menus={menus} />
			<div className="flex flex-row flex-wrap gap-1 py-1 border-y border-t-[var(--w98-shadow)] border-b-white">
				<button className="w98-btn" onClick={p.downloadPng} disabled={!p.hasViewer}>
					Save PNG
				</button>
				<button className="w98-btn" onClick={p.downloadStructure} disabled={p.structure === null}>
					Save {p.structureExtension.toUpperCase()}
				</button>
				<button className="w98-btn" onClick={p.downloadBundle} disabled={p.models.length === 0}>
					Save ZIP
				</button>
				<button className="w98-btn" onClick={() => p.setAdvancedOpen(true)} disabled={busy}>
					Advanced...
				</button>
				<button className="w98-btn" onClick={() => p.setBatchOpen(true)} disabled={busy}>
					Batch...
				</button>
				<label className="flex items-center gap-1 ml-auto pr-2">
					<input type="checkbox" checked={p.localOnly} onChange={(e) => p.setLocalOnly(e.target.checked)} />
					Local-only
				</label>
			</div>

			<div className="flex-1 min-h-0 flex flex-col md:flex-row gap-2 p-1 pt-2 overflow-y-auto md:overflow-hidden">
				<div className="md:w-[38%] md:min-w-80 md:max-w-xl flex flex-col gap-2 md:min-h-0 order-2 md:order-1">
					<fieldset className="w98-groupbox flex flex-col md:flex-1 md:min-h-0">
						<legend>Chains &amp; Ligands</legend>
						<div className="w98-sunken bg-white flex flex-col md:flex-1 md:min-h-0">
							<div className="grid grid-cols-[2rem_5rem_1fr_3rem_1.75rem] bg-[var(--w98-face)]">
								<span className="w98-btn !min-w-0 !px-1 text-left">ID</span>
								<span className="w98-btn !min-w-0 !px-1 text-left">Type</span>
								<span className="w98-btn !min-w-0 !px-1 text-left">Sequence / SMILES</span>
								<span className="w98-btn !min-w-0 !px-1 text-left">×/Fmt</span>
								<span className="w98-btn !min-w-0 !px-1" />
							</div>
							<ol className="max-h-64 md:max-h-none md:flex-1 overflow-y-auto">
								{p.inputs.length === 0 && (
									<li className="p-2 text-[var(--w98-shadow)]">(none) - use File &gt; Search UniProt or add a chain below.</li>
								)}
								{p.inputs.map((input, index) => {
									const bad = invalidResidues(input.type, input.sequence, input.ligandFormat);
									return (
										<li key={index} className="grid grid-cols-[2rem_5rem_1fr_3rem_1.75rem] items-center gap-0 px-0.5 py-px">
											<span className="px-1 font-bold">{input.id}</span>
											<TypeSelect label={`Chain ${input.id} type`} value={input.type} disabled={busy} onChange={(type) => p.updateChain(index, { type })} />
											<input
												aria-label={`Chain ${input.id} sequence`}
												aria-invalid={bad.length > 0}
												title={bad.length > 0 ? `Not valid ${moleculeName(input.type)}: ${bad.join(" ")}` : undefined}
												type="text"
												value={input.sequence}
												disabled={busy}
												onChange={(event) => p.updateChain(index, { sequence: event.target.value })}
												className="w98-field min-w-0 ml-1 font-mono"
											/>
											{input.type === "ligand" ? (
												<select
													aria-label={`Ligand ${input.id} format`}
													value={input.ligandFormat ?? "smiles"}
													disabled={busy}
													onChange={(e) => p.updateChain(index, { ligandFormat: e.target.value as LigandFormat })}
													className="w98-field min-w-0 ml-0.5 text-[10px]"
												>
													<option value="smiles">SMI</option>
													<option value="ccd">CCD</option>
												</select>
											) : (
												<input
													type="number"
													min={1}
													max={12}
													aria-label={`Chain ${input.id} copies`}
													value={input.copies ?? 1}
													disabled={busy}
													onChange={(e) => p.updateChain(index, { copies: Math.max(1, Math.min(12, Number(e.target.value) || 1)) })}
													className="w98-field min-w-0 ml-0.5 text-right"
												/>
											)}
											<button className="w98-titlebar-button !w-5 !h-[18px] mx-auto" aria-label={`Remove chain ${input.id}`} disabled={busy} onClick={() => p.removeChain(index)}>
												<svg width="8" height="8" viewBox="0 0 8 8" aria-hidden>
													<path d="M1 1L7 7M7 1L1 7" stroke="currentColor" strokeWidth="1.5" />
												</svg>
											</button>
										</li>
									);
								})}
							</ol>
						</div>
					</fieldset>

					<fieldset className="w98-groupbox">
						<legend>Add chain or ligand</legend>
						<form
							className="flex flex-row gap-1"
							onSubmit={(event) => {
								event.preventDefault();
								p.addDraft();
							}}
						>
							<TypeSelect label="New chain type" value={p.draft.type} disabled={busy} onChange={(type) => p.setDraft({ ...p.draft, type })} />
							{p.draft.type === "ligand" && (
								<select
									aria-label="New ligand format"
									value={p.draft.ligandFormat}
									disabled={busy}
									onChange={(e) => p.setDraft({ ...p.draft, ligandFormat: e.target.value as LigandFormat })}
									className="w98-field w-14 shrink-0"
								>
									<option value="smiles">SMI</option>
									<option value="ccd">CCD</option>
								</select>
							)}
							<input
								aria-label="New chain sequence"
								aria-invalid={p.draftInvalid.length > 0}
								type="text"
								value={p.draft.sequence}
								disabled={busy}
								onChange={(event) => p.setDraft({ ...p.draft, sequence: event.target.value })}
								placeholder={
									p.draft.type === "ligand" && p.draft.ligandFormat === "ccd"
										? "ATP, ZN..."
										: SEQUENCE_PLACEHOLDERS[p.draft.type]
								}
								className="w98-field flex-1 min-w-0 font-mono"
							/>
							<button type="submit" className="w98-btn !min-w-0" disabled={busy || p.draft.sequence.trim() === "" || p.draftInvalid.length > 0}>
								<u>A</u>dd
							</button>
						</form>
						{p.draftInvalid.length > 0 && (
							<p className="text-[#a00000] pt-1">Not valid {moleculeName(p.draft.type)}: {p.draftInvalid.join(" ")}</p>
						)}
					</fieldset>

					<div className="flex flex-row flex-wrap gap-2 justify-end items-center">
						<label className="flex items-center gap-1 mr-auto">
							<span>
								<u>M</u>odel:
							</span>
							<select className="w98-field" value={p.model} disabled={busy} onChange={(event) => p.setModel(event.target.value as Model)}>
								{Object.entries(MODEL_LABELS).map(([value, label]) => (
									<option key={value} value={value}>{label}</option>
								))}
							</select>
						</label>
						<button className="w98-btn" onClick={() => p.setSearchOpen(true)} disabled={busy}>
							UniProt...
						</button>
						<button className="w98-btn" onClick={() => p.setServerOpen(true)} disabled={busy}>
							My Server...
						</button>
						{p.editingJob && (
							<button className="w98-btn" onClick={p.cancelEdit}>
								Cancel Edit
							</button>
						)}
						<button
							className="w98-btn w98-btn-default"
							onClick={p.editingJob ? p.saveJob : p.predict}
							disabled={busy || p.serverBusy || p.inputs.length === 0}
						>
							{p.editingJob ? "Save Job" : p.localOnly ? "Queue Local" : "Predict & Render"}
						</button>
					</div>
				</div>

				<div className="md:flex-1 flex flex-col gap-2 min-w-0 md:min-h-0 order-1 md:order-2">
					<div className="w98-sunken h-[50vh] md:h-auto md:flex-1 md:min-h-0">
						<div className="relative w-full h-full bg-black">
							{p.structure !== null && (
								<MoleculeViewer
									structure={p.structure}
									background={VIEWER_BACKGROUND.win98}
									viewerStyle={style}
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
							{p.structure === null && (
								<pre className="absolute inset-0 p-3 text-[#00ff00] font-mono text-xs whitespace-pre-wrap">
									{`Fold98 Molecular Viewer\n\nNo structure loaded.\n\n> Add chains or ligands on the left, then choose Run > Predict & Render (F5).\n> ${busy ? "Folding, please wait..." : "Ready."}`}
								</pre>
							)}
						</div>
					</div>
					<ConfidencePanel p={p} variant="win98" />
					<fieldset className="w98-groupbox">
						<legend>Display</legend>
						<div className="flex flex-row flex-wrap items-center gap-x-3 gap-y-2">
							<label className="flex items-center gap-1">
								Style:
								<select
									className="w98-field"
									value={style.representation}
									onChange={(event) => p.setViewerStyle({ ...style, representation: event.target.value as Representation })}
								>
									{Object.entries(REPRESENTATION_LABELS).map(([value, label]) => (
										<option key={value} value={value}>{label}</option>
									))}
								</select>
							</label>
							<label className="flex items-center gap-1">
								Colour:
								<select
									className="w98-field"
									value={style.color}
									onChange={(event) => p.setViewerStyle({ ...style, color: event.target.value as ColorScheme })}
								>
									{Object.entries(COLOR_LABELS).map(([value, label]) => (
										<option key={value} value={value}>{label}</option>
									))}
								</select>
							</label>
							<label className="flex items-center gap-1">
								<input type="checkbox" checked={style.surface} onChange={(event) => p.setViewerStyle({ ...style, surface: event.target.checked })} />
								Surface
							</label>
							<label className="flex items-center gap-1">
								<input type="checkbox" checked={style.spin} onChange={(event) => p.setViewerStyle({ ...style, spin: event.target.checked })} />
								Spin
							</label>
							<label className="flex items-center gap-1 flex-1 min-w-40">
								File name:
								<input type="text" className="w98-field flex-1 min-w-0" value={p.name} onChange={(event) => p.setName(event.target.value)} />
							</label>
						</div>
					</fieldset>
				</div>
			</div>

			<div className="w98-statusbar">
				<span className="flex-1">
					{p.editingJob
						? `Editing job "${p.editingJob.name}". Save it with Run > Save Job (F5).`
						: busy
							? "Predicting..."
							: p.lastRun && p.structure !== null
								? `Done. ${MODEL_LABELS[p.lastRun.model]} took ${(p.lastRun.durationMs / 1000).toFixed(1)} s.`
								: p.localOnly
									? "Ready (Local-only Private mode)"
									: "Ready"}
				</span>
				<span className="w-44">
					{p.totalChains} chain{p.totalChains === 1 ? "" : "s"}, {p.totalResidues} residues
				</span>
				<span className="w-20 hidden sm:block">{MODEL_LABELS[p.model]}</span>
			</div>

			<UniprotDialog p={p} />
			<AboutDialog open={aboutOpen} onClose={() => setAboutOpen(false)} />
			<ErrorDialog p={p} />
			<NoticeDialog p={p} />
			<ServerDialog p={p} />
			<ProgressDialog p={p} />
			<AdvancedDialog p={p} variant="win98" />
			<BatchDialog p={p} variant="win98" />
		</div>
	);
}
