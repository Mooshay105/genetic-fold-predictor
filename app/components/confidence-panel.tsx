"use client";

import { useState } from "react";
import { plddtColor } from "@/utils/confidence";
import { PaeHeatmap } from "./pae-heatmap";
import { SequenceStrip } from "./sequence-strip";
import { MODEL_LABELS, Predictor } from "./use-predictor";

type Tab = "none" | "sequence" | "pae" | "align" | "provenance";

export function ConfidencePanel({ p }: { p: Predictor }) {
	const [tab, setTab] = useState<Tab>("none");
	const [pdbInput, setPdbInput] = useState("");
	const [alignBusy, setAlignBusy] = useState(false);

	if (!p.structure) return null;

	const conf = p.confidence;
	const meanPlddt = conf?.complexPlddt ?? (p.parsedResidues.length > 0 ? p.residueSummary.meanPlddt : undefined);
	const hasPae = Boolean(conf?.pae && conf.pae.length > 0);

	const btnClass = (active: boolean) =>
		`border border-line/60 rounded px-2 py-0.5 text-xs cursor-pointer whitespace-nowrap inline-flex items-center justify-center max-md:min-h-10 max-md:px-2.5 ${
					active ? "bg-line text-background font-semibold" : "hover:bg-line/10"
				}`;

	const toggleTab = (next: Tab) => setTab((cur) => (cur === next ? "none" : next));

	const onUploadReference = async (file: File) => {
		const text = await file.text();
		const format: "pdb" | "cif" = file.name.toLowerCase().endsWith(".pdb") ? "pdb" : "cif";
		p.alignAgainstStructure({ label: file.name, text, format });
	};

	const onFetchPdbOverlay = async () => {
		if (!pdbInput.trim()) return;
		setAlignBusy(true);
		await p.alignAgainstPdbId(pdbInput);
		setAlignBusy(false);
	};

	return (
		<div
			className="border-t border-line/40 bg-background px-2.5 py-1.5 flex flex-col gap-2 text-xs"
		>
			<div className="flex flex-row flex-wrap items-center gap-2">
				{p.models.length > 1 && (
					<label className="inline-flex items-center gap-1">
						<span className="text-secondary-font-color">Model:</span>
						<select
							aria-label="Predicted model rank"
							value={p.activeModelIndex}
							onChange={(e) => p.setActiveModelIndex(Number(e.target.value))}
							className="border border-line rounded px-1.5 py-0.5 bg-background max-md:min-h-10 max-md:px-2"
						>
							{p.models.map((m, idx) => (
								<option key={m.index} value={idx}>
									Rank {idx + 1}
									{m.confidence?.confidenceScore !== undefined
										? ` (${m.confidence.confidenceScore.toFixed(2)})`
										: m.confidence?.ptm !== undefined
											? ` (pTM ${m.confidence.ptm.toFixed(2)})`
											: ""}
								</option>
							))}
						</select>
					</label>
				)}

				{meanPlddt !== undefined && (
					<span className="inline-flex items-center gap-1 font-mono" title="Mean predicted Local Distance Difference Test (0–100)">
						<span
							className="inline-block w-2.5 h-2.5 rounded-full"
							style={{ backgroundColor: plddtColor(meanPlddt) }}
						/>
						<span>pLDDT {meanPlddt.toFixed(1)}</span>
					</span>
				)}
				{conf?.ptm !== undefined && (
					<span className="font-mono" title="Predicted TM-score (0–1)">
						pTM {conf.ptm.toFixed(2)}
					</span>
				)}
				{conf?.iptm !== undefined && (
					<span className="font-mono" title="Interface predicted TM-score (0–1)">
						ipTM {conf.iptm.toFixed(2)}
					</span>
				)}
				{conf?.ligandIptm !== undefined && (
					<span className="font-mono" title="Protein–ligand interface pTM">
						lig-ipTM {conf.ligandIptm.toFixed(2)}
					</span>
				)}
				{conf?.confidenceScore !== undefined && (
					<span className="font-mono" title="Composite ranking confidence">
						Score {conf.confidenceScore.toFixed(2)}
					</span>
				)}
				{conf?.affinity && (conf.affinity.predValue !== undefined || conf.affinity.probabilityBinary !== undefined) && (
					<span
						className="font-mono px-1.5 py-0.5 rounded bg-emerald-600/20 border border-emerald-500/40"
						title="Predicted binding affinity (Boltz-2)"
					>
						{conf.affinity.predValue !== undefined ? `Affinity ${conf.affinity.predValue.toFixed(2)}` : "Affinity"}
						{conf.affinity.probabilityBinary !== undefined
							? ` · Binder ${(conf.affinity.probabilityBinary * 100).toFixed(0)}%`
							: ""}
					</span>
				)}
				{p.provenance?.msaMode === "single" && (
					<span
						className="px-1.5 py-0.5 rounded border border-amber-400/50 text-amber-300"
						title="Single-sequence prediction without evolutionary MSA may have reduced accuracy on orphan or multi-domain proteins."
					>
						Single-seq (no MSA)
					</span>
				)}

				<div className="sm:ml-auto flex flex-row flex-wrap gap-1">
					<button type="button" onClick={() => toggleTab("sequence")} className={btnClass(tab === "sequence")}>
						Sequence ({p.residueSummary.chains.length})
					</button>
					<button
						type="button"
						onClick={() => toggleTab("pae")}
						title={hasPae ? "Inspect 2D PAE matrix" : "This prediction has no PAE matrix"}
						className={btnClass(tab === "pae")}
					>
						PAE
					</button>
					<button type="button" onClick={() => toggleTab("align")} className={btnClass(tab === "align")}>
						Align / Measure
						{p.measurements.length > 0 ? ` (${p.measurements.length})` : ""}
					</button>
					<button type="button" onClick={() => toggleTab("provenance")} className={btnClass(tab === "provenance")}>
						Provenance
					</button>
				</div>
			</div>

			{tab === "sequence" && (
				<SequenceStrip
					residues={p.parsedResidues}
					chains={p.residueSummary.chains}
					hiddenChains={p.hiddenChains}
					highlight={p.highlight}
					onToggleChain={p.toggleChainVisibility}
					onSelectResidue={(sel) => p.setHighlight(sel)}
				/>
			)}

			{tab === "pae" && !hasPae && (
				<p className="text-secondary-font-color">
					This prediction did not include a PAE matrix.
				</p>
			)}

			{tab === "pae" && hasPae && conf?.pae && (
				<PaeHeatmap
					matrix={conf.pae}
					paeSize={conf.paeSize}
					residues={p.parsedResidues}
					chains={p.residueSummary.chains}
					onSelectPair={(sel) => p.setHighlight(sel)}
				/>
			)}

			{tab === "align" && (
				<div className="flex flex-col gap-2">
					<div className="flex flex-row flex-wrap items-center gap-2">
						<span className="font-semibold">3D Superposition (Kabsch Cα):</span>
						<input
							type="text"
							value={pdbInput}
							onChange={(e) => setPdbInput(e.target.value)}
							placeholder="PDB ID (e.g. 1CRN)"
							aria-label="Reference PDB ID"
							className="border border-line rounded px-2 py-0.5 bg-background w-32 max-md:min-h-10"
						/>
						<button
							type="button"
							disabled={alignBusy || pdbInput.trim() === ""}
							onClick={onFetchPdbOverlay}
							className={btnClass(false)}
						>
							{alignBusy ? "Fetching..." : "Align to PDB"}
						</button>
						<label className={`${btnClass(false)} inline-flex items-center`}>
							Upload .cif / .pdb
							<input
								type="file"
								accept=".cif,.mmcif,.pdb"
								className="hidden"
								onChange={(e) => {
									const f = e.target.files?.[0];
									if (f) onUploadReference(f);
									e.target.value = "";
								}}
							/>
						</label>
						{p.models.length > 1 && (
							<select
								aria-label="Align to another ensemble model"
								defaultValue=""
								onChange={(e) => {
									const idx = Number(e.target.value);
									const m = p.models[idx];
									if (m) {
										p.alignAgainstStructure({
											label: `Rank ${idx + 1}`,
											text: m.text,
											format: m.format,
										});
									}
									e.target.value = "";
								}}
								className="border border-line rounded px-1.5 py-0.5 bg-background max-md:min-h-10 max-md:px-2 max-w-full"
							>
								<option value="">Align vs ensemble model...</option>
								{p.models.map((m, idx) =>
									idx === p.activeModelIndex ? null : (
										<option key={m.index} value={idx}>
											Rank {idx + 1}
										</option>
									),
								)}
							</select>
						)}
						{p.overlay && (
							<button type="button" onClick={() => p.setOverlay(null)} className={btnClass(false)}>
								Clear overlay
							</button>
						)}
					</div>
					{p.overlay && (
						<p className="text-fuchsia-300">
							Superposed <b>{p.overlay.label}</b>: Cα RMSD = <b>{p.overlay.rmsd.toFixed(2)} Å</b>, TM-score ={" "}
							<b>{p.overlay.tmScore.toFixed(3)}</b> (shown in translucent magenta).
						</p>
					)}
					<div className="flex flex-row flex-wrap items-center gap-2">
						<span className="font-semibold">Distance ruler:</span>
						<button
							type="button"
							onClick={() => p.setMeasureMode(!p.measureMode)}
							className={btnClass(p.measureMode)}
						>
							{p.measureMode ? "Measuring (click 2 atoms)..." : "Measure distances"}
						</button>
						{p.measurements.length > 0 && (
							<button type="button" onClick={p.clearMeasurements} className={btnClass(false)}>
								Clear ({p.measurements.length})
							</button>
						)}
						{p.highlight && (
							<button type="button" onClick={() => p.setHighlight(null)} className={btnClass(false)}>
								Clear highlight
							</button>
						)}
					</div>
					{p.measurements.length > 0 && (
						<ul className="flex flex-row flex-wrap gap-2 font-mono">
							{p.measurements.map((m) => (
								<li key={m.id} className="px-1.5 py-0.5 rounded border border-line/40">
									{m.labelA} ↔ {m.labelB}: <b>{m.distance.toFixed(2)} Å</b>
								</li>
							))}
						</ul>
					)}
				</div>
			)}

			{tab === "provenance" && (
				<div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-1 font-mono">
					<div>
						<span className="text-secondary-font-color">Model: </span>
						{p.provenance ? MODEL_LABELS[p.provenance.model] : MODEL_LABELS[p.model]}
					</div>
					<div>
						<span className="text-secondary-font-color">Backend: </span>
						{p.provenance?.backend ?? "unknown"}
					</div>
					<div>
						<span className="text-secondary-font-color">MSA: </span>
						{p.provenance?.msaMode ?? "single"}
					</div>
					{p.provenance?.engineVersion && (
						<div>
							<span className="text-secondary-font-color">Engine: </span>
							{p.provenance.engineVersion}
						</div>
					)}
					{p.provenance?.enginePackage && (
						<div>
							<span className="text-secondary-font-color">Package: </span>
							{p.provenance.enginePackage}
						</div>
					)}
					{p.provenance?.serverVersion && (
						<div>
							<span className="text-secondary-font-color">fold-server: </span>
							{p.provenance.serverVersion}
						</div>
					)}
					{p.provenance?.modelRevision && (
						<div className="col-span-2 sm:col-span-3 break-all">
							<span className="text-secondary-font-color">Weights: </span>
							{p.provenance.modelRevision}
						</div>
					)}
					{p.provenance?.options?.recyclingSteps !== undefined && (
						<div>
							<span className="text-secondary-font-color">Recycles: </span>
							{p.provenance.options.recyclingSteps}
						</div>
					)}
					{p.provenance?.options?.samplingSteps !== undefined && (
						<div>
							<span className="text-secondary-font-color">Steps: </span>
							{p.provenance.options.samplingSteps}
						</div>
					)}
					{p.provenance?.options?.seed !== undefined && (
						<div>
							<span className="text-secondary-font-color">Seed: </span>
							{p.provenance.options.seed}
						</div>
					)}
					{p.provenance?.timestamp && (
						<div className="col-span-2">
							<span className="text-secondary-font-color">Timestamp: </span>
							{new Date(p.provenance.timestamp).toLocaleString()}
						</div>
					)}
				</div>
			)}
		</div>
	);
}
