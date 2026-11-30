"use client";

import { useState } from "react";
import { COMMON_LIGANDS } from "@/utils/bio-formats";
import { MsaMode } from "@/utils/types";
import { useModal } from "./use-modal";
import { Predictor } from "./use-predictor";
import { TitleBar } from "./win98";

type Tab = "io" | "inference" | "constraints" | "templates";

export function AdvancedDialog({
	p,
	variant = "modern",
}: {
	p: Predictor;
	variant?: "modern" | "win98";
}) {
	const isW98 = variant === "win98";
	const close = () => p.setAdvancedOpen(false);
	const [modalRef, onBackdropClick] = useModal(p.advancedOpen, close);
	const [tab, setTab] = useState<Tab>("io");

	// I/O tab states
	const [fastaText, setFastaText] = useState("");
	const [yamlText, setYamlText] = useState("");
	const [pdbId, setPdbId] = useState("");
	const [pdbBusy, setPdbBusy] = useState(false);

	// Pocket constraint builder
	const [pocketBinder, setPocketBinder] = useState("B");
	const [pocketContacts, setPocketContacts] = useState("A:10, A:14, A:22");
	const [pocketDist, setPocketDist] = useState(6);

	// Bond constraint builder
	const [bondA, setBondA] = useState("A:12:SG");
	const [bondB, setBondB] = useState("B:1:C1");

	const inputCls = isW98 ? "w98-field" : "border border-line rounded px-2 py-1 bg-background text-sm";
	const btnCls = isW98
		? "w98-btn"
		: "border border-line rounded px-2 py-1 bg-background hover:bg-line/10 cursor-pointer text-sm whitespace-nowrap disabled:opacity-40";
	const tabBtn = (active: boolean) =>
		isW98
			? `w98-btn !min-w-0 ${active ? "!font-bold" : ""}`
			: `border border-line/60 rounded px-2.5 py-1 text-xs cursor-pointer ${
					active ? "bg-line text-background font-bold" : "hover:bg-line/10"
				}`;

	const addPocket = () => {
		const contacts: [string, number][] = [];
		for (const part of pocketContacts.split(/[\s,;]+/)) {
			const match = /^([A-Z]):(\d+)$/i.exec(part.trim());
			if (match) {
				contacts.push([match[1].toUpperCase(), Number(match[2])]);
			}
		}
		if (contacts.length === 0 || !pocketBinder.trim()) return;
		p.setConstraints((prev) => [
			...prev,
			{ type: "pocket", binder: pocketBinder.trim().toUpperCase(), contacts, maxDistance: pocketDist },
		]);
	};

	const addBond = () => {
		const m1 = /^([A-Z]):(\d+):([A-Za-z0-9]+)$/i.exec(bondA.trim());
		const m2 = /^([A-Z]):(\d+):([A-Za-z0-9]+)$/i.exec(bondB.trim());
		if (!m1 || !m2) return;
		p.setConstraints((prev) => [
			...prev,
			{
				type: "bond",
				atom1: [m1[1].toUpperCase(), Number(m1[2]), m1[3].toUpperCase()],
				atom2: [m2[1].toUpperCase(), Number(m2[2]), m2[3].toUpperCase()],
			},
		]);
	};

	const onUploadTemplate = async (file: File) => {
		const text = await file.text();
		const format: "cif" | "pdb" = file.name.toLowerCase().endsWith(".pdb") ? "pdb" : "cif";
		p.setTemplates((prev) => [...prev, { name: file.name, format, text }]);
	};

	const content = (
		<div className="flex flex-col gap-3 max-h-[75vh] overflow-y-auto text-sm">
			<div className="flex flex-row flex-wrap gap-1.5 border-b border-line/30 pb-2">
				<button type="button" onClick={() => setTab("io")} className={tabBtn(tab === "io")}>
					Import / Export
				</button>
				<button type="button" onClick={() => setTab("inference")} className={tabBtn(tab === "inference")}>
					Inference &amp; MSA
				</button>
				<button type="button" onClick={() => setTab("constraints")} className={tabBtn(tab === "constraints")}>
					Constraints ({p.constraints.length})
				</button>
				<button type="button" onClick={() => setTab("templates")} className={tabBtn(tab === "templates")}>
					Templates ({p.templates.length})
				</button>
			</div>

			{tab === "io" && (
				<div className="flex flex-col gap-3">
					<div className="flex flex-col gap-1.5">
						<p className="font-semibold">Fetch from RCSB PDB</p>
						<div className="flex flex-row gap-2">
							<input
								type="text"
								value={pdbId}
								onChange={(e) => setPdbId(e.target.value)}
								placeholder="4-character PDB ID (e.g. 1CRN, 6LU7)"
								className={`${inputCls} flex-1`}
							/>
							<button
								type="button"
								disabled={pdbBusy || pdbId.trim() === ""}
								onClick={async () => {
									setPdbBusy(true);
									const ok = await p.loadFromPdbId(pdbId);
									setPdbBusy(false);
									if (ok) close();
								}}
								className={btnCls}
							>
								{pdbBusy ? "Loading..." : "Load PDB Chains"}
							</button>
						</div>
					</div>

					<div className="flex flex-col gap-1.5">
						<div className="flex flex-row items-center justify-between">
							<p className="font-semibold">Import FASTA / Multi-FASTA</p>
							<label className={`${btnCls} inline-flex items-center`}>
								Upload .fasta
								<input
									type="file"
									accept=".fa,.fasta,.faa,.fna,.txt"
									className="hidden"
									onChange={async (e) => {
										const file = e.target.files?.[0];
										if (!file) return;
										const txt = await file.text();
										if (p.importFastaText(txt, file.name.replace(/\.[^.]+$/, ""))) close();
										e.target.value = "";
									}}
								/>
							</label>
						</div>
						<textarea
							rows={3}
							value={fastaText}
							onChange={(e) => setFastaText(e.target.value)}
							placeholder={">Chain_A\nMKTAYIAKQRQISFVKSHFSRQLEERLGLIEVQ"}
							className={`${inputCls} font-mono text-xs`}
						/>
						<button
							type="button"
							disabled={fastaText.trim() === ""}
							onClick={() => {
								if (p.importFastaText(fastaText)) {
									setFastaText("");
									close();
								}
							}}
							className={`${btnCls} self-start`}
						>
							Append FASTA chains
						</button>
					</div>

					<div className="flex flex-col gap-1.5">
						<div className="flex flex-row items-center justify-between gap-2 flex-wrap">
							<p className="font-semibold">Boltz-2 YAML Import / Export</p>
							<div className="flex flex-row gap-1.5">
								<label className={`${btnCls} inline-flex items-center`}>
									Upload .yaml
									<input
										type="file"
										accept=".yaml,.yml"
										className="hidden"
										onChange={async (e) => {
											const file = e.target.files?.[0];
											if (!file) return;
											const txt = await file.text();
											if (p.importBoltzYamlText(txt, file.name.replace(/\.[^.]+$/, ""))) close();
											e.target.value = "";
										}}
									/>
								</label>
								<button
									type="button"
									disabled={p.inputs.length === 0}
									onClick={p.exportYaml}
									className={btnCls}
								>
									Export current YAML
								</button>
							</div>
						</div>
						<textarea
							rows={3}
							value={yamlText}
							onChange={(e) => setYamlText(e.target.value)}
							placeholder={"version: 1\nsequences:\n  - protein:\n      id: A\n      sequence: MKTAYIAKQRQ..."}
							className={`${inputCls} font-mono text-xs`}
						/>
						<button
							type="button"
							disabled={yamlText.trim() === ""}
							onClick={() => {
								if (p.importBoltzYamlText(yamlText)) {
									setYamlText("");
									close();
								}
							}}
							className={`${btnCls} self-start`}
						>
							Load Boltz YAML
						</button>
					</div>

					<div className="flex flex-col gap-1.5">
						<p className="font-semibold">Quick-Add Common Cofactors &amp; Ions</p>
						<div className="flex flex-row flex-wrap gap-1.5">
							{COMMON_LIGANDS.map((lig) => (
								<button
									key={lig.label}
									type="button"
									onClick={() => p.addLigandPreset(lig.value, lig.format, lig.label)}
									className={btnCls}
								>
									+ {lig.label}
								</button>
							))}
						</div>
					</div>
				</div>
			)}

			{tab === "inference" && (
				<div className="flex flex-col gap-3">
					<label className="flex flex-col gap-1">
						<span className="font-semibold">MSA Source</span>
						<select
							value={p.options.msaMode ?? "single"}
							onChange={(e) => p.setOptions((prev) => ({ ...prev, msaMode: e.target.value as MsaMode }))}
							className={inputCls}
						>
							<option value="single">Single sequence (fast, private; custom per-chain MSAs still used)</option>
							<option value="server">MMseqs2 MSA server (ColabFold / local fold-server MSA)</option>
						</select>
						<span className={isW98 ? "text-xs text-[var(--w98-shadow)]" : "text-xs text-secondary-font-color"}>
							Note: Cloud MMseqs2 sends protein sequences to api.colabfold.com. Enable Private / Local-only mode + a self-hosted{" "}
							<code>fold-server --msa-server-url</code> to keep proprietary sequences on-premise.
						</span>
					</label>

					<div className="grid grid-cols-2 gap-3">
						<label className="flex flex-col gap-1">
							<span>Recycling steps (1–10)</span>
							<input
								type="number"
								min={1}
								max={10}
								value={p.options.recyclingSteps ?? 3}
								onChange={(e) =>
									p.setOptions((prev) => ({ ...prev, recyclingSteps: Math.max(1, Math.min(10, Number(e.target.value) || 3)) }))
								}
								className={inputCls}
							/>
						</label>
						<label className="flex flex-col gap-1">
							<span>Diffusion sampling steps (10–200)</span>
							<input
								type="number"
								min={10}
								max={200}
								value={p.options.samplingSteps ?? 50}
								onChange={(e) =>
									p.setOptions((prev) => ({ ...prev, samplingSteps: Math.max(10, Math.min(200, Number(e.target.value) || 50)) }))
								}
								className={inputCls}
							/>
						</label>
						<label className="flex flex-col gap-1">
							<span>Ensemble models (1–5)</span>
							<input
								type="number"
								min={1}
								max={5}
								value={p.options.diffusionSamples ?? 1}
								onChange={(e) =>
									p.setOptions((prev) => ({
										...prev,
										diffusionSamples: Math.max(1, Math.min(5, Number(e.target.value) || 1)),
									}))
								}
								className={inputCls}
							/>
						</label>
						<label className="flex flex-col gap-1">
							<span>Step scale (0.5–3.0)</span>
							<input
								type="number"
								step="0.05"
								min={0.5}
								max={3.0}
								value={p.options.stepScale ?? 1.638}
								onChange={(e) =>
									p.setOptions((prev) => ({
										...prev,
										stepScale: Math.max(0.5, Math.min(3.0, Number(e.target.value) || 1.638)),
									}))
								}
								className={inputCls}
							/>
						</label>
						<label className="flex flex-col gap-1">
							<span>Random seed (optional)</span>
							<input
								type="number"
								placeholder="Random"
								value={p.options.seed ?? ""}
								onChange={(e) =>
									p.setOptions((prev) => ({
										...prev,
										seed: e.target.value === "" ? undefined : Number(e.target.value),
									}))
								}
								className={inputCls}
							/>
						</label>
						<label className="flex flex-row items-center gap-2 self-end pb-1 cursor-pointer">
							<input
								type="checkbox"
								checked={Boolean(p.options.usePotentials)}
								onChange={(e) => p.setOptions((prev) => ({ ...prev, usePotentials: e.target.checked }))}
							/>
							<span>Physical steering potentials</span>
						</label>
					</div>
				</div>
			)}

			{tab === "constraints" && (
				<div className="flex flex-col gap-3">
					<div className="flex flex-col gap-1.5 border border-line/30 rounded p-2">
						<p className="font-semibold">Binding Pocket Constraint</p>
						<div className="flex flex-row flex-wrap gap-2 items-center">
							<label className="flex items-center gap-1">
								Binder chain:
								<input
									type="text"
									maxLength={2}
									value={pocketBinder}
									onChange={(e) => setPocketBinder(e.target.value)}
									className={`${inputCls} w-14`}
								/>
							</label>
							<label className="flex items-center gap-1 flex-1 min-w-44">
								Contacts (Chain:Res):
								<input
									type="text"
									value={pocketContacts}
									onChange={(e) => setPocketContacts(e.target.value)}
									className={`${inputCls} flex-1 font-mono`}
								/>
							</label>
							<label className="flex items-center gap-1">
								Max Å:
								<input
									type="number"
									min={2}
									max={20}
									value={pocketDist}
									onChange={(e) => setPocketDist(Number(e.target.value) || 6)}
									className={`${inputCls} w-16`}
								/>
							</label>
							<button type="button" onClick={addPocket} className={btnCls}>
								Add Pocket
							</button>
						</div>
					</div>

					<div className="flex flex-col gap-1.5 border border-line/30 rounded p-2">
						<p className="font-semibold">Covalent Bond Constraint</p>
						<div className="flex flex-row flex-wrap gap-2 items-center">
							<input
								type="text"
								value={bondA}
								onChange={(e) => setBondA(e.target.value)}
								placeholder="A:12:SG"
								aria-label="Atom 1 (Chain:Res:Atom)"
								className={`${inputCls} w-28 font-mono`}
							/>
							<span>↔</span>
							<input
								type="text"
								value={bondB}
								onChange={(e) => setBondB(e.target.value)}
								placeholder="B:1:C1"
								aria-label="Atom 2 (Chain:Res:Atom)"
								className={`${inputCls} w-28 font-mono`}
							/>
							<button type="button" onClick={addBond} className={btnCls}>
								Add Bond
							</button>
						</div>
					</div>

					<ul className="flex flex-col gap-1">
						{p.constraints.length === 0 && (
							<li className={isW98 ? "text-[var(--w98-shadow)]" : "text-secondary-font-color"}>
								No constraints configured.
							</li>
						)}
						{p.constraints.map((c, idx) => (
							<li key={idx} className="flex flex-row items-center justify-between gap-2 border border-line/30 rounded px-2 py-1 font-mono text-xs">
								<span>
									{c.type === "pocket"
										? `Pocket: binder ${c.binder} ↔ ${c.contacts.map(([ch, pos]) => `${ch}:${pos}`).join(", ")} (≤${c.maxDistance ?? 6} Å)`
										: `Bond: ${c.atom1[0]}:${c.atom1[1]}:${c.atom1[2]} ↔ ${c.atom2[0]}:${c.atom2[1]}:${c.atom2[2]}`}
								</span>
								<button
									type="button"
									onClick={() => p.setConstraints((prev) => prev.filter((_, i) => i !== idx))}
									className={btnCls}
								>
									Remove
								</button>
							</li>
						))}
					</ul>
				</div>
			)}

			{tab === "templates" && (
				<div className="flex flex-col gap-2">
					<p className={isW98 ? "text-xs text-[var(--w98-shadow)]" : "text-xs text-secondary-font-color"}>
						Attach experimental <code>.cif</code> or <code>.pdb</code> templates to guide Boltz-2 folding (requires your local <code>fold-server</code>).
					</p>
					<label className={`${btnCls} self-start inline-flex items-center`}>
						+ Add template (.cif / .pdb)
						<input
							type="file"
							accept=".cif,.mmcif,.pdb"
							className="hidden"
							onChange={(e) => {
								const f = e.target.files?.[0];
								if (f) onUploadTemplate(f);
								e.target.value = "";
							}}
						/>
					</label>
					<ul className="flex flex-col gap-1">
						{p.templates.length === 0 && (
							<li className={isW98 ? "text-[var(--w98-shadow)]" : "text-secondary-font-color"}>
								No templates attached.
							</li>
						)}
						{p.templates.map((tpl, idx) => (
							<li key={idx} className="flex flex-row items-center justify-between gap-2 border border-line/30 rounded px-2 py-1 text-xs">
								<span className="font-mono truncate">
									{tpl.name} ({tpl.format.toUpperCase()}, {(tpl.text.length / 1024).toFixed(1)} KB)
								</span>
								<button
									type="button"
									onClick={() => p.setTemplates((prev) => prev.filter((_, i) => i !== idx))}
									className={btnCls}
								>
									Remove
								</button>
							</li>
						))}
					</ul>
				</div>
			)}
		</div>
	);

	if (isW98) {
		return (
			<dialog ref={modalRef} className="w98-dialog">
				<div className="w98-window" style={{ width: "min(620px, calc(100vw - 16px))" }}>
					<TitleBar title="Advanced Settings & Import/Export" onClose={close} />
					<div className="p-2 flex flex-col gap-2">
						{content}
						<div className="flex justify-end">
							<button type="button" className="w98-btn w98-btn-default" onClick={close}>
								OK
							</button>
						</div>
					</div>
				</div>
			</dialog>
		);
	}

	return (
		<dialog
			ref={modalRef}
			onClick={onBackdropClick}
			className="m-auto w-[min(44rem,calc(100vw-2rem))] max-h-[85vh] overflow-hidden border-2 border-line rounded-2xl bg-background text-font-color p-0 backdrop:bg-black/70"
		>
			<div className="flex flex-col p-3 gap-3">
				<div className="flex flex-row justify-between items-center">
					<h2 className="text-xl font-bold">Advanced Settings &amp; I/O</h2>
					<button type="button" onClick={close} className={btnCls}>
						Done
					</button>
				</div>
				{content}
			</div>
		</dialog>
	);
}
