"use client";

import { useState } from "react";
import { CrossIcon } from "./icons";
import { button, control } from "./ui";
import { Predictor } from "./use-predictor";
import { COMMON_MODIFICATIONS } from "@/utils/bio-formats";
import { MOLECULE_LABELS, MOLECULE_UNITS, invalidResidues, moleculeName } from "@/utils/chains";
import { countMsaSequences, parseCustomMsa } from "@/utils/msa";
import { LigandFormat, MoleculeType, PredictionInput } from "@/utils/types";
import { EXAMPLE_PROTEIN } from "@/utils/tour";

export function TypeSelect({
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
				<label className="flex items-center gap-1 cursor-pointer max-md:py-1.5">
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
				<label className="flex items-center gap-1 cursor-pointer max-md:py-1.5">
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
					className={`${control} !py-0.5 max-w-full min-w-0`}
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
								className="text-secondary-font-color hover:text-font-color cursor-pointer max-md:px-1.5 max-md:py-1"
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

export function ChainList({ p }: { p: Predictor }) {
	const [expandedChain, setExpandedChain] = useState<number | null>(null);

	return (
		<ol data-tour="chains" className="flex flex-col gap-3 px-3 py-3 md:flex-1 md:overflow-y-auto">
			{p.inputs.length === 0 && (
				<li className="text-secondary-font-color text-center my-auto py-8 px-4 flex flex-col items-center gap-3">
					<span>Nothing to fold yet. Paste a sequence below or search UniProt.</span>
					<button type="button" onClick={() => p.addExample(EXAMPLE_PROTEIN)} className={button}>
						Try ubiquitin, a small human protein
					</button>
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
								className={`w-7 h-7 shrink-0 rounded-full border border-line flex items-center justify-center font-bold text-sm ${p.loading ? "opacity-40" : ""}`}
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
								onChange={(event) => p.updateChain(index, { sequence: event.target.value })}
								className={`${control} w-full min-w-0 font-mono text-sm ${bad.length > 0 ? "border-red-400" : ""}`}
							/>
							<button
								onClick={() => p.removeChain(index)}
								disabled={p.loading}
								aria-label={`Remove chain ${input.id}`}
								className="rounded-lg p-1 hover:bg-line/10 cursor-pointer disabled:opacity-40 max-md:min-h-10 max-md:min-w-10 inline-flex items-center justify-center"
							>
								<CrossIcon />
							</button>
						</div>
						<div className="text-xs text-secondary-font-color pl-9 flex flex-row flex-wrap items-center gap-1.5">
							<span>
								{input.sequence.length} {MOLECULE_UNITS[input.type]}
							</span>
							{badges.map((b) => (
								<span key={b} className="rounded bg-line/15 px-1 text-font-color">
									{b}
								</span>
							))}
							<button
								type="button"
								onClick={() => setExpandedChain(isExpanded ? null : index)}
								disabled={p.loading}
								aria-expanded={isExpanded}
								className="underline hover:text-font-color cursor-pointer disabled:opacity-40 max-md:py-2"
							>
								{isExpanded ? "Hide options" : "Options"}
							</button>
							{bad.length > 0 && (
								<span className="text-red-400 basis-full">
									Not valid {moleculeName(input.type)}: {bad.join(" ")}
								</span>
							)}
						</div>
						{isExpanded && <ChainDetails input={input} index={index} p={p} />}
					</li>
				);
			})}
		</ol>
	);
}
