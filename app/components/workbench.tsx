"use client";

import { useAuth } from "@clerk/nextjs";
import { useAccountDialogs } from "./account-dialogs";
import { useEffect, useState } from "react";
import { loadViewer } from "@/utils/viewer-loader";
import { AdvancedDialog, AdvancedTab } from "./advanced-dialog";
import { BatchDialog } from "./batch-dialog";
import { ChainList, TypeSelect } from "./chain-editor";
import { ConfidencePanel } from "./confidence-panel";
import { DesignDialog, DesignTab } from "./design-dialog";
import { PlusIcon, SearchIcon } from "./icons";
import { JobsDialog } from "./jobs-dialog";
import { Menu, MenuCheckbox, MenuItem, MenuLink, MenuSeparator } from "./menu";
import { MoleculeViewer } from "./molecule-viewer";
import { SiteHeader } from "./site-header";
import { button, control, primaryButton, viewerControlSize } from "./ui";
import { UniprotDialog } from "./uniprot-dialog";
import { UpdateDialog } from "./update-dialog";
import { MODEL_LABELS, Predictor } from "./use-predictor";
import { Model } from "@/utils/actions";
import { SEQUENCE_PLACEHOLDERS, moleculeName } from "@/utils/chains";
import { engineMissing, isCloudModel } from "@/utils/models";
import { EXAMPLE_PROTEIN } from "@/utils/tour";
import { LigandFormat } from "@/utils/types";
import {
	COLOR_LABELS,
	ColorScheme,
	REPRESENTATION_LABELS,
	Representation,
	VIEWER_BACKGROUND,
} from "@/utils/viewer-style";

function predictLabel(p: Predictor): string {
	if (p.editingJob) return "Save job";
	if (p.loading) return "Predicting...";
	if (p.localOnly || !isCloudModel(p.model)) return "Queue on fold-server";
	return "Predict";
}

export function Workbench({ p, onAppTour, onLearn }: { p: Predictor; onAppTour: () => void; onLearn: () => void }) {
	const { openSettings } = useAccountDialogs();
	const { isSignedIn } = useAuth();
	const [advancedTab, setAdvancedTab] = useState<AdvancedTab>("io");
	const [designTab, setDesignTab] = useState<DesignTab>("rfdiffusion");
	useEffect(() => {
		const timer = setTimeout(() => loadViewer().catch(() => {}), 2000);
		return () => clearTimeout(timer);
	}, []);
	const openAdvanced = (tab: AdvancedTab) => {
		setAdvancedTab(tab);
		p.setAdvancedOpen(true);
	};
	const openDesign = (tab: DesignTab) => {
		setDesignTab(tab);
		p.setDesignOpen(true);
	};
	const activeJobs = p.server.info ? p.server.info.queued + p.server.info.running : 0;

	return (
		<div className="flex flex-col md:h-dvh">
			<SiteHeader
				home={isSignedIn ? "/" : "/workbench"}
				actions={
					<button
						type="button"
						data-tour="jobs"
						onClick={() => p.setServerOpen(true)}
						className={`${button} relative`}
						aria-label={activeJobs > 0 ? `Jobs, ${activeJobs} queued or running` : undefined}
					>
						Jobs
						{activeJobs > 0 && (
							<span className="absolute -top-2 -right-1.5 grid h-5 min-w-5 place-items-center rounded-full bg-line px-1 text-xs font-bold tabular-nums text-background">
								{activeJobs > 99 ? "99+" : activeJobs}
							</span>
						)}
					</button>
				}
			>
				<nav data-tour="menus" aria-label="Workbench menus" className="flex flex-row flex-wrap items-center justify-between sm:justify-start gap-0.5">
					<Menu label="File">
						<MenuItem onSelect={() => p.setSearchOpen(true)} disabled={p.loading}>
							Search UniProt...
						</MenuItem>
						<MenuItem onSelect={() => openAdvanced("io")} disabled={p.loading}>
							Import PDB, FASTA or YAML...
						</MenuItem>
						<MenuItem onSelect={() => p.addExample(EXAMPLE_PROTEIN)} disabled={p.loading}>
							Add example protein
						</MenuItem>
						<MenuSeparator />
						<MenuItem onSelect={p.downloadPng} disabled={!p.hasViewer}>
							Download image
						</MenuItem>
						<MenuItem onSelect={p.downloadStructure} disabled={p.structure === null} hint={`.${p.structureExtension}`}>
							Download structure
						</MenuItem>
						<MenuItem onSelect={p.downloadBundle} disabled={p.models.length === 0} hint=".zip">
							Download full result
						</MenuItem>
						<MenuItem onSelect={p.exportYaml} disabled={p.inputs.length === 0} hint=".yaml">
							Export Boltz input
						</MenuItem>
						<MenuSeparator />
						<MenuItem onSelect={p.clearChains} disabled={p.loading || p.inputs.length === 0}>
							Clear all chains
						</MenuItem>
					</Menu>
					<Menu label="Run">
						<MenuItem onSelect={() => openAdvanced("inference")}>Prediction options...</MenuItem>
						<MenuItem onSelect={() => openAdvanced("constraints")} hint={p.constraints.length ? `${p.constraints.length}` : undefined}>
							Constraints...
						</MenuItem>
						<MenuItem onSelect={() => openAdvanced("templates")} hint={p.templates.length ? `${p.templates.length}` : undefined}>
							Templates...
						</MenuItem>
						<MenuSeparator />
						<MenuItem onSelect={() => p.setBatchOpen(true)} disabled={p.loading}>
							Batch screen...
						</MenuItem>
						<MenuItem
							onSelect={p.queueCurrent}
							disabled={!p.server.connection || p.serverBusy || p.inputs.length === 0}
						>
							Queue chains on fold-server
						</MenuItem>
						<MenuItem onSelect={() => p.setServerOpen(true)}>Jobs and history...</MenuItem>
					</Menu>
					<Menu label="Design">
						<MenuItem onSelect={() => openDesign("rfdiffusion")} disabled={p.loading}>
							RFdiffusion backbone...
						</MenuItem>
						<MenuItem onSelect={() => openDesign("proteinmpnn")} disabled={p.loading}>
							ProteinMPNN sequence...
						</MenuItem>
						<MenuItem onSelect={() => openDesign("rfd4-proteina")} disabled={p.loading}>
							RFD4-Proteina co-design...
						</MenuItem>
					</Menu>
					<Menu label="View">
						<MenuCheckbox
							checked={Boolean(p.viewerStyle.surface)}
							onChange={(surface) => p.setViewerStyle({ ...p.viewerStyle, surface })}
						>
							Surface
						</MenuCheckbox>
						<MenuCheckbox checked={p.viewerStyle.spin} onChange={(spin) => p.setViewerStyle({ ...p.viewerStyle, spin })}>
							Spin
						</MenuCheckbox>
						<MenuCheckbox checked={p.measureMode} onChange={p.setMeasureMode} disabled={p.structure === null}>
							Measure distances
						</MenuCheckbox>
					</Menu>
					<Menu label="Help">
						<MenuItem onSelect={onAppTour}>Take the app tour</MenuItem>
						<MenuItem onSelect={onLearn}>Learn protein folding...</MenuItem>
						<MenuSeparator />
						<MenuLink href="/docs">Docs &amp; fold-server setup</MenuLink>
						<MenuLink href="/credits">Credits</MenuLink>
						<MenuLink href="/privacy">Privacy &amp; cookies</MenuLink>
						<MenuSeparator />
						<p className="px-2.5 py-1.5 text-sm text-secondary-font-color whitespace-nowrap">Version {p.site.label}</p>
					</Menu>
				</nav>
			</SiteHeader>

			<main className="flex-1 min-h-0 flex flex-col md:flex-row">
				<aside className="md:w-[26rem] md:shrink-0 flex flex-col border-t-2 md:border-t-0 md:border-r-2 border-line md:min-h-0 order-2 md:order-1">
					<div className="flex flex-col gap-0.5 px-3 pt-3">
						<input
							aria-label="Job name"
							type="text"
							value={p.name}
							onChange={(event) => p.setName(event.target.value)}
							placeholder="Name this job"
							className="text-xl font-bold bg-transparent rounded-lg px-1 -mx-1 hover:bg-line/5 focus:bg-line/5 min-w-0 max-md:min-h-10"
						/>
						<p className="text-secondary-font-color text-sm">
							{p.inputs.length === 0
								? "No chains yet"
								: `${p.totalChains} chain${p.totalChains === 1 ? "" : "s"}, ${p.totalResidues} residues`}
						</p>
					</div>

					<ChainList p={p} />

					<div className="flex flex-col gap-2 px-3 pb-3 pt-3 border-t border-line/25">
						{p.editingJob && (
							<div className="flex flex-row items-center gap-2 border border-line/60 rounded-lg px-2 py-1 text-sm">
								<span className="flex-1 min-w-0">
									Editing queued job <b>{p.editingJob.name}</b>. Change the chains, then press Save job.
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
							<div role="status" className="flex flex-row items-start gap-2 border border-green-400/60 rounded-lg px-2 py-1 text-sm">
								<p className="flex-1 min-w-0 [overflow-wrap:anywhere]">{p.notice}</p>
								<button
									onClick={() => p.setNotice("")}
									className="underline text-secondary-font-color hover:text-font-color cursor-pointer"
								>
									Dismiss
								</button>
							</div>
						)}
						{p.error && (
							<p
								role="alert"
								className="text-red-400 border border-red-400/60 rounded-lg px-2 py-1 text-sm max-h-40 overflow-y-auto [overflow-wrap:anywhere]"
							>
								{p.error}
							</p>
						)}

						<form
							data-tour="add-chain"
							className="flex flex-row flex-wrap md:flex-nowrap gap-1.5"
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
									onChange={(e) => p.setDraft({ ...p.draft, ligandFormat: e.target.value as LigandFormat })}
									className={`${control} w-auto min-w-24 shrink-0 text-sm`}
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
								onChange={(event) => p.setDraft({ ...p.draft, sequence: event.target.value })}
								placeholder={
									p.draft.type === "ligand" && p.draft.ligandFormat === "ccd"
										? "ATP, ZN, HEM..."
										: SEQUENCE_PLACEHOLDERS[p.draft.type]
								}
								className={`${control} flex-1 basis-32 min-w-0 font-mono text-sm ${p.draftInvalid.length > 0 ? "border-red-400" : ""}`}
							/>
							<button
								type="submit"
								disabled={p.loading || p.draft.sequence.trim() === "" || p.draftInvalid.length > 0}
								aria-label="Add chain"
								className={`${button} p-1 max-md:min-w-10 inline-flex items-center justify-center`}
							>
								<PlusIcon />
							</button>
							<button
								type="button"
								data-tour="search"
								onClick={() => p.setSearchOpen(true)}
								disabled={p.loading}
								aria-label="Search UniProt"
								title="Search UniProt"
								className={`${button} p-1 max-md:min-w-10 inline-flex items-center justify-center`}
							>
								<SearchIcon />
							</button>
						</form>
						{p.draftInvalid.length > 0 && (
							<p className="text-xs text-red-400">
								Not valid {moleculeName(p.draft.type)}: {p.draftInvalid.join(" ")}
							</p>
						)}

						{p.isSingleSequenceWarning && p.inputs.length > 0 && (
							<div data-tour="msa" className="flex flex-row flex-wrap items-center justify-between gap-2 text-xs text-amber-300/90 border border-amber-400/30 rounded-lg px-2 py-1">
								<span>Single-sequence mode, no MSA.</span>
								<div className="flex flex-row flex-wrap items-center gap-2 whitespace-nowrap">
									{!p.localOnly && isCloudModel(p.model) && (
										<button
											type="button"
											onClick={() => p.setOptions((prev) => ({ ...prev, msaMode: "nvidia" }))}
											className="underline hover:text-amber-200 cursor-pointer max-md:py-2"
										>
											Use NVIDIA MSA
										</button>
									)}
									<button
										type="button"
										onClick={() => p.setOptions((prev) => ({ ...prev, msaMode: "server" }))}
										className="underline hover:text-amber-200 cursor-pointer max-md:py-2"
									>
										Use MMseqs2 MSA
									</button>
								</div>
							</div>
						)}

						<div data-tour="predict" className="flex flex-row flex-wrap items-center gap-2">
							<select
								aria-label="Prediction model"
								value={p.model}
								disabled={p.loading}
								onChange={(event) => p.setModel(event.target.value as Model)}
								className={`${control} py-1.5 min-w-0 max-w-full flex-1 basis-40`}
							>
								<optgroup label="NVIDIA Cloud & Fold Server">
									<option value="boltz2">{MODEL_LABELS.boltz2}</option>
								</optgroup>
								<optgroup label="Fold Server (Local)">
									{(["boltz1", "chai1", "protenix", "openfold3", "esmfold", "alphafold3"] as const).map((engine) => (
										<option key={engine} value={engine}>
											{MODEL_LABELS[engine]}
											{engineMissing(engine, p.server.info?.engines) ? " (not on your server)" : ""}
										</option>
									))}
								</optgroup>
							</select>
							<button
								onClick={p.editingJob ? p.saveJob : p.predict}
								disabled={p.loading || p.serverBusy || p.inputs.length === 0}
								className={`${primaryButton} flex-1 basis-fit`}
							>
								{predictLabel(p)}
							</button>
						</div>
						{p.localOnly && (
							<p className="text-xs text-secondary-font-color">
								Private mode is on: sequences go only to your fold-server.{" "}
								<button type="button" onClick={() => openSettings("fold-servers")} className="underline hover:text-font-color cursor-pointer">
									Change
								</button>
							</p>
						)}
					</div>
				</aside>

				<section className="flex-1 flex flex-col min-w-0 order-1 md:order-2">
					<div
						data-tour="viewer"
						className={`relative ${p.structure === null && !p.loading ? "h-[28svh]" : "h-[50svh]"} md:h-auto md:flex-1 md:min-h-0`}
					>
						{p.structure !== null && (
							<MoleculeViewer
								structure={p.structure}
								background={VIEWER_BACKGROUND}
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
								onStopMeasure={() => p.setMeasureMode(false)}
								status={
									p.lastRun && !p.loading
										? `${MODEL_LABELS[p.lastRun.model]}, ${(p.lastRun.durationMs / 1000).toFixed(1)} s`
										: undefined
								}
								toolbar={
									<>
										<select
											aria-label="Representation"
											value={p.viewerStyle.representation}
											onChange={(event) =>
												p.setViewerStyle({ ...p.viewerStyle, representation: event.target.value as Representation })
											}
											className={`${control} ${viewerControlSize} bg-background/85 max-w-full`}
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
											onChange={(event) => p.setViewerStyle({ ...p.viewerStyle, color: event.target.value as ColorScheme })}
											className={`${control} ${viewerControlSize} bg-background/85 max-w-full`}
										>
											{Object.entries(COLOR_LABELS).map(([value, label]) => (
												<option key={value} value={value}>
													{label}
												</option>
											))}
										</select>
									</>
								}
							/>
						)}
						{p.structure === null && !p.loading && (
							<div className="absolute inset-0 flex flex-col items-center justify-center text-secondary-font-color/60 gap-1 text-center px-4">
								<p className="text-xl md:text-2xl">The predicted structure appears here.</p>
								<p>
									Add chains <span className="md:hidden">below</span>
									<span className="hidden md:inline">on the left</span>, then press Predict.
								</p>
							</div>
						)}
						{p.loading && (
							<div className="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-background/70">
								<div className="w-10 h-10 rounded-full border-4 border-line/20 border-t-line motion-safe:animate-spin" />
								<p className="text-secondary-font-color text-center px-4">
									Folding {p.totalChains === 1 ? "1 chain" : `${p.totalChains} chains`} with {MODEL_LABELS[p.model]}
									{p.options.msaMode === "nvidia"
										? " and NVIDIA MSA Search"
										: p.options.msaMode === "server"
											? " and an MMseqs2 MSA"
											: ""}
									. This can take a few minutes.
								</p>
								<button type="button" onClick={p.cancelCloudPrediction} className={button}>
									Cancel
								</button>
							</div>
						)}
					</div>

					<ConfidencePanel p={p} />
				</section>
			</main>

			<UniprotDialog p={p} />
			<JobsDialog p={p} />
			<AdvancedDialog p={p} tab={advancedTab} setTab={setAdvancedTab} />
			<DesignDialog p={p} tab={designTab} setTab={setDesignTab} />
			<BatchDialog p={p} />
			<UpdateDialog site={p.site} />
		</div>
	);
}
