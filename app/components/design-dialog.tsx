"use client";

import { useState } from "react";
import { DesignedSequence, mmcifToPdb } from "@/utils/bio-formats";
import {
	ProteinaDesign,
	ProteinaTask,
	runProteinMpnn,
	runRfd4Proteina,
	runRfdiffusion,
} from "@/utils/design-actions";
import { DESIGN_MODEL_LABELS, DesignModel } from "@/utils/models";
import { MAX_DESIGN_INPUT_CHARS } from "@/utils/nvidia";
import { button, control, dialogClass, primaryButton } from "./ui";
import { useModal } from "./use-modal";
import { Predictor } from "./use-predictor";

/** Active tab inside `DesignDialog`. */
export type DesignTab = DesignModel;

/** Labels for each supported RFD4-Proteina generative task. */
const PROTEINA_TASK_LABELS: Record<ProteinaTask, string> = {
	generation: "De novo generation",
	motif_scaffolding: "Motif scaffolding",
	small_molecule_binder: "Small-molecule binder",
	antibody_design: "Antibody design",
	enzyme_design: "Enzyme design",
	inverse_folding: "Inverse folding",
};

export function DesignDialog({
	p,
	tab,
	setTab,
}: {
	p: Predictor;
	tab: DesignTab;
	setTab: (tab: DesignTab) => void;
}) {
	const close = () => p.setDesignOpen(false);
	const [modalRef, onBackdropClick] = useModal(p.designOpen, close);

	const [busy, setBusy] = useState(false);
	const [designError, setDesignError] = useState("");

	const [contigs, setContigs] = useState("80-120");
	const [hotspots, setHotspots] = useState("");
	const [diffSteps, setDiffSteps] = useState(50);
	const [rfInputPdb, setRfInputPdb] = useState("");
	const [rfOutput, setRfOutput] = useState<{ text: string; durationMs: number } | null>(null);

	const [mpnnPdb, setMpnnPdb] = useState("");
	const [mpnnCount, setMpnnCount] = useState(4);
	const [mpnnTemp, setMpnnTemp] = useState(0.1);
	const [mpnnSoluble, setMpnnSoluble] = useState(false);
	const [mpnnCaOnly, setMpnnCaOnly] = useState(false);
	const [mpnnResults, setMpnnResults] = useState<DesignedSequence[]>([]);

	const [proteinaTask, setProteinaTask] = useState<ProteinaTask>("generation");
	const [proteinaReplicates, setProteinaReplicates] = useState(1);
	const [proteinaCif, setProteinaCif] = useState("");
	const [proteinaResults, setProteinaResults] = useState<ProteinaDesign[]>([]);
	const [proteinaWarnings, setProteinaWarnings] = useState<string[]>([]);

	const inputCls = `${control} text-sm`;
	const btnCls = `${button} text-sm`;
	const tabBtn = (active: boolean) =>
		`border border-line/60 rounded-lg px-2.5 py-1 max-md:min-h-10 text-sm cursor-pointer ${active ? "bg-line text-background font-bold" : "hover:bg-line/10"}`;

	const viewerToPdb = (): string | null => {
		if (!p.structure) return null;
		if (p.structure.format === "pdb") return p.structure.text;
		const converted = mmcifToPdb(p.structure.text);
		return converted || null;
	};

	const readStructureFileAsPdb = async (file: File): Promise<string> => {
		const text = await file.text();
		if (file.name.toLowerCase().endsWith(".cif") || file.name.toLowerCase().endsWith(".mmcif")) {
			return mmcifToPdb(text);
		}
		return text;
	};

	const tooLarge = (text: string): boolean => {
		if (text.length <= MAX_DESIGN_INPUT_CHARS) return false;
		setDesignError(`That structure is too large to send (the limit is about ${Math.round(MAX_DESIGN_INPUT_CHARS / 1000)} KB of text). Trim it to the chains you need.`);
		return true;
	};

	const submitRfdiffusion = async () => {
		if (tooLarge(rfInputPdb)) return;
		setBusy(true);
		setDesignError("");
		try {
			const res = await runRfdiffusion({
				contigs,
				diffusionSteps: diffSteps,
				inputPdb: rfInputPdb.trim() || undefined,
				hotspotRes: hotspots
					.split(/[\s,;]+/)
					.map((s) => s.trim())
					.filter(Boolean),
			});
			if (!res.ok) {
				setDesignError(res.message);
			} else {
				setRfOutput({
					text: res.structure.text,
					durationMs: res.durationMs,
				});
			}
		} catch {
			setDesignError("RFdiffusion request failed. Try again.");
		} finally {
			setBusy(false);
		}
	};

	const submitProteinMpnn = async () => {
		if (tooLarge(mpnnPdb)) return;
		setBusy(true);
		setDesignError("");
		try {
			const res = await runProteinMpnn({
				inputPdb: mpnnPdb,
				numSeqPerTarget: mpnnCount,
				samplingTemp: mpnnTemp,
				useSolubleModel: mpnnSoluble,
				caOnly: mpnnCaOnly,
			});
			if (!res.ok) {
				setDesignError(res.message);
			} else {
				setMpnnResults(res.sequences);
			}
		} catch {
			setDesignError("ProteinMPNN request failed. Try again.");
		} finally {
			setBusy(false);
		}
	};

	const submitProteina = async () => {
		if (tooLarge(proteinaCif)) return;
		setBusy(true);
		setDesignError("");
		try {
			const res = await runRfd4Proteina({
				task: proteinaTask,
				inputCif: proteinaCif,
				numReplicates: proteinaReplicates,
			});
			if (!res.ok) {
				setDesignError(res.message);
			} else {
				setProteinaResults(res.designs);
				setProteinaWarnings(res.warnings ?? []);
			}
		} catch {
			setDesignError("RFD4-Proteina request failed. Try again.");
		} finally {
			setBusy(false);
		}
	};

	return (
		<dialog
			ref={modalRef}
			onClick={onBackdropClick}
			className={`${dialogClass} w-[min(48rem,calc(100vw-2rem))]`}
		>
			<div className="flex flex-col p-3 gap-3 max-h-[85vh] max-md:max-h-[calc(100dvh-1rem)] text-sm">
				<div className="flex flex-row justify-between items-center gap-2">
					<h2 className="text-xl font-bold">Protein design (NVIDIA BioNeMo)</h2>
					<button type="button" onClick={close} className={btnCls}>
						Done
					</button>
				</div>

				<div className="flex flex-col gap-3 min-h-0 flex-1 overflow-y-auto">
				<div className="flex flex-row flex-wrap gap-1.5 border-b border-line/30 pb-2">
					{(["rfdiffusion", "proteinmpnn", "rfd4-proteina"] as DesignTab[]).map((id) => (
						<button
							key={id}
							type="button"
							onClick={() => {
								setTab(id);
								setDesignError("");
							}}
							className={tabBtn(tab === id)}
						>
							{DESIGN_MODEL_LABELS[id]}
						</button>
					))}
				</div>

				{p.localOnly && (
					<p role="alert" className="text-amber-300 border border-amber-400/40 rounded-lg px-2 py-1.5 text-xs">
						Private / Local-only mode is on. Turn it off in Settings &gt; Fold servers to call NVIDIA Cloud design models.
					</p>
				)}

				{designError && (
					<p role="alert" className="text-red-400 border border-red-400/60 rounded-lg px-2 py-1.5 text-xs [overflow-wrap:anywhere]">
						{designError}
					</p>
				)}

				{tab === "rfdiffusion" && (
					<div className="flex flex-col gap-3">
						<p className="text-xs text-secondary-font-color">
							Generate a de novo protein backbone or target binder with RFdiffusion, then send the PDB to ProteinMPNN to design its sequence.
						</p>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<label className="flex flex-col gap-1">
								<span className="font-semibold">Contigs</span>
								<input
									type="text"
									value={contigs}
									onChange={(e) => setContigs(e.target.value)}
									placeholder="80-120 or A10-100/0 50-100"
									className={`${inputCls} font-mono`}
								/>
							</label>
							<label className="flex flex-col gap-1">
								<span className="font-semibold">Diffusion steps (1-50)</span>
								<input
									type="number"
									min={1}
									max={50}
									value={diffSteps}
									onChange={(e) => setDiffSteps(Math.max(1, Math.min(50, Number(e.target.value) || 50)))}
									className={inputCls}
								/>
							</label>
						</div>
						<label className="flex flex-col gap-1">
							<span className="font-semibold">Hotspot residues (optional, for binder design)</span>
							<input
								type="text"
								value={hotspots}
								onChange={(e) => setHotspots(e.target.value)}
								placeholder="A50, A51, A52"
								className={`${inputCls} font-mono`}
							/>
						</label>
						<div className="flex flex-col gap-1">
							<div className="flex flex-row flex-wrap items-center justify-between gap-2">
								<span className="font-semibold">Target / motif PDB (optional)</span>
								<div className="flex flex-row flex-wrap gap-1.5">
									<button
										type="button"
										disabled={!p.structure}
										onClick={() => {
											const pdb = viewerToPdb();
											if (pdb) setRfInputPdb(pdb);
											else setDesignError("Could not convert current structure to PDB.");
										}}
										className={btnCls}
									>
										Use viewer structure
									</button>
									<label className={`${btnCls} inline-flex items-center`}>
										Upload .pdb / .cif
										<input
											type="file"
											accept=".pdb,.cif,.mmcif"
											className="hidden"
											onChange={async (e) => {
												const file = e.target.files?.[0];
												if (file) setRfInputPdb(await readStructureFileAsPdb(file));
												e.target.value = "";
											}}
										/>
									</label>
								</div>
							</div>
							<textarea
								rows={3}
								value={rfInputPdb}
								onChange={(e) => setRfInputPdb(e.target.value)}
								placeholder="Leave empty for unconditional backbone design, or paste/load a target PDB."
								className={`${inputCls} font-mono text-xs`}
							/>
						</div>
						<button
							type="button"
							disabled={busy || p.localOnly || contigs.trim() === ""}
							onClick={submitRfdiffusion}
							className={`${primaryButton} self-start`}
						>
							{busy ? "Generating backbone..." : "Generate backbone"}
						</button>
						{rfOutput && (
							<div className="flex flex-col gap-2 border border-line/40 rounded-lg p-2.5">
								<p className="text-xs text-secondary-font-color">
									Generated PDB ({(rfOutput.durationMs / 1000).toFixed(1)} s).
								</p>
								<div className="flex flex-row flex-wrap gap-2">
									<button
										type="button"
										onClick={() => {
											p.loadDesignedStructure({ text: rfOutput.text, format: "pdb" }, "RFdiffusion backbone");
											close();
										}}
										className={btnCls}
									>
										Open in 3D viewer
									</button>
									<button
										type="button"
										onClick={() => {
											setMpnnPdb(rfOutput.text);
											setTab("proteinmpnn");
										}}
										className={btnCls}
									>
										Send to ProteinMPNN
									</button>
								</div>
							</div>
						)}
					</div>
				)}

				{tab === "proteinmpnn" && (
					<div className="flex flex-col gap-3">
						<p className="text-xs text-secondary-font-color">
							Inverse-fold a 3D protein backbone into candidate amino acid sequences, then load any sequence back into the workbench to fold and validate.
						</p>
						<div className="flex flex-col gap-1">
							<div className="flex flex-row flex-wrap items-center justify-between gap-2">
								<span className="font-semibold">Input backbone PDB</span>
								<div className="flex flex-row flex-wrap gap-1.5">
									<button
										type="button"
										disabled={!p.structure}
										onClick={() => {
											const pdb = viewerToPdb();
											if (pdb) setMpnnPdb(pdb);
											else setDesignError("Could not convert current structure to PDB.");
										}}
										className={btnCls}
									>
										Use viewer structure
									</button>
									<label className={`${btnCls} inline-flex items-center`}>
										Upload .pdb / .cif
										<input
											type="file"
											accept=".pdb,.cif,.mmcif"
											className="hidden"
											onChange={async (e) => {
												const file = e.target.files?.[0];
												if (file) setMpnnPdb(await readStructureFileAsPdb(file));
												e.target.value = "";
											}}
										/>
									</label>
								</div>
							</div>
							<textarea
								rows={4}
								value={mpnnPdb}
								onChange={(e) => setMpnnPdb(e.target.value)}
								placeholder="Paste PDB coordinates, load the current viewer structure, or send an RFdiffusion backbone."
								className={`${inputCls} font-mono text-xs`}
							/>
						</div>
						<div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
							<label className="flex flex-col gap-1">
								<span>Sequences (1-20)</span>
								<input
									type="number"
									min={1}
									max={20}
									value={mpnnCount}
									onChange={(e) => setMpnnCount(Math.max(1, Math.min(20, Number(e.target.value) || 4)))}
									className={inputCls}
								/>
							</label>
							<label className="flex flex-col gap-1">
								<span>Temperature</span>
								<input
									type="number"
									step="0.05"
									min={0.01}
									max={1.0}
									value={mpnnTemp}
									onChange={(e) => setMpnnTemp(Math.max(0.01, Math.min(1.0, Number(e.target.value) || 0.1)))}
									className={inputCls}
								/>
							</label>
							<label className="flex flex-row items-center gap-1.5 self-end pb-1 cursor-pointer">
								<input
									type="checkbox"
									checked={mpnnSoluble}
									onChange={(e) => setMpnnSoluble(e.target.checked)}
								/>
								<span>Soluble model</span>
							</label>
							<label className="flex flex-row items-center gap-1.5 self-end pb-1 cursor-pointer">
								<input
									type="checkbox"
									checked={mpnnCaOnly}
									onChange={(e) => setMpnnCaOnly(e.target.checked)}
								/>
								<span>C-alpha only</span>
							</label>
						</div>
						<button
							type="button"
							disabled={busy || p.localOnly || mpnnPdb.trim() === ""}
							onClick={submitProteinMpnn}
							className={`${primaryButton} self-start`}
						>
							{busy ? "Designing sequences..." : "Design sequences"}
						</button>
						{mpnnResults.length > 0 && (
							<ul className="flex flex-col gap-1.5">
								{mpnnResults.map((seq, idx) => (
									<li key={`${seq.name}-${idx}`} className="flex flex-col gap-1 border border-line/40 rounded-lg p-2">
										<div className="flex flex-row flex-wrap items-center justify-between gap-2 text-xs">
											<span className="font-semibold">
												{seq.name}
												{seq.score !== undefined ? ` · score ${seq.score.toFixed(3)}` : ""}
												{seq.seqRecovery !== undefined ? ` · recovery ${(seq.seqRecovery * 100).toFixed(1)}%` : ""}
											</span>
											<button
												type="button"
												onClick={() => {
													p.loadDesignedSequence(seq.sequence, seq.name);
													close();
												}}
												className={btnCls}
											>
												Load into chains
											</button>
										</div>
										<p className="font-mono text-xs break-all text-secondary-font-color">{seq.sequence}</p>
									</li>
								))}
							</ul>
						)}
					</div>
				)}

				{tab === "rfd4-proteina" && (
					<div className="flex flex-col gap-3">
						<p className="text-xs text-secondary-font-color">
							Generate all-atom structures and amino acid sequences together with NVIDIA RFD4-Proteina. It only takes an
							annotated mmCIF file, where the atoms to keep and the design conditions are written as extra columns, so load the
							file prepared for your task.
						</p>
						<div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
							<label className="flex flex-col gap-1">
								<span className="font-semibold">Task</span>
								<select
									value={proteinaTask}
									onChange={(e) => setProteinaTask(e.target.value as ProteinaTask)}
									className={inputCls}
								>
									{(Object.entries(PROTEINA_TASK_LABELS) as [ProteinaTask, string][]).map(([value, label]) => (
										<option key={value} value={value}>
											{label}
										</option>
									))}
								</select>
							</label>
							<label className="flex flex-col gap-1">
								<span className="font-semibold">Replicates (1-8)</span>
								<input
									type="number"
									min={1}
									max={8}
									value={proteinaReplicates}
									onChange={(e) => setProteinaReplicates(Math.max(1, Math.min(8, Number(e.target.value) || 1)))}
									className={inputCls}
								/>
							</label>
						</div>
						<div className="flex flex-col gap-1">
							<div className="flex flex-row flex-wrap items-center justify-between gap-2">
								<span className="font-semibold">Annotated mmCIF input</span>
								<div className="flex flex-row flex-wrap gap-1.5">
									<button
										type="button"
										disabled={p.structure?.format !== "cif"}
										onClick={() => {
											if (p.structure?.format === "cif") setProteinaCif(p.structure.text);
										}}
										className={btnCls}
									>
										Use viewer structure
									</button>
									<label className={`${btnCls} inline-flex items-center`}>
										Upload .cif
										<input
											type="file"
											accept=".cif,.mmcif"
											className="hidden"
											onChange={async (e) => {
												const file = e.target.files?.[0];
												if (file) setProteinaCif(await file.text());
												e.target.value = "";
											}}
										/>
									</label>
								</div>
							</div>
							<textarea
								rows={3}
								value={proteinaCif}
								onChange={(e) => setProteinaCif(e.target.value)}
								placeholder="Paste or load the annotated mmCIF for your task. PDB files are not accepted."
								className={`${inputCls} font-mono text-xs`}
							/>
						</div>
						<button
							type="button"
							disabled={busy || p.localOnly || proteinaCif.trim() === ""}
							onClick={submitProteina}
							className={`${primaryButton} self-start`}
						>
							{busy ? "Running RFD4-Proteina..." : "Run RFD4-Proteina"}
						</button>
						{proteinaWarnings.length > 0 && (
							<p className="text-xs text-amber-300">{proteinaWarnings.join(" ")}</p>
						)}
						{proteinaResults.length > 0 && (
							<ul className="flex flex-col gap-1.5">
								{proteinaResults.map((design, idx) => (
									<li key={`${design.designId}-${idx}`} className="flex flex-col gap-1.5 border border-line/40 rounded-lg p-2">
										<div className="flex flex-row flex-wrap items-center justify-between gap-2 text-xs">
											<span className="font-semibold">{design.designId}</span>
											<div className="flex flex-row flex-wrap gap-1.5">
												{design.structure && (
													<button
														type="button"
														onClick={() => {
															p.loadDesignedStructure(design.structure!, design.designId);
															close();
														}}
														className={btnCls}
													>
														Open in 3D viewer
													</button>
												)}
												{design.sequence && (
													<button
														type="button"
														onClick={() => {
															p.loadDesignedSequence(design.sequence!, design.designId);
															close();
														}}
														className={btnCls}
													>
														Load sequence
													</button>
												)}
											</div>
										</div>
										{design.sequence && (
											<p className="font-mono text-xs break-all text-secondary-font-color">{design.sequence}</p>
										)}
									</li>
								))}
							</ul>
						)}
					</div>
				)}
				</div>
			</div>
		</dialog>
	);
}
