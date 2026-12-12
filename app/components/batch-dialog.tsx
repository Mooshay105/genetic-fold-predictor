"use client";

import { useMemo, useState } from "react";
import { BatchJobSpec, parseBatchCsv, parseFasta, parseMutationScan } from "@/utils/bio-formats";
import { useModal } from "./use-modal";
import { Predictor } from "./use-predictor";
import { button, control, dialogClass, primaryButton } from "./ui";

type BatchTab = "mutations" | "fasta" | "csv";

export function BatchDialog({ p }: { p: Predictor }) {
	const close = () => p.setBatchOpen(false);
	const [modalRef, onBackdropClick] = useModal(p.batchOpen, close);
	const [tab, setTab] = useState<BatchTab>("mutations");

	const [targetChainIdx, setTargetChainIdx] = useState(0);
	const [mutationSpec, setMutationSpec] = useState("");
	const [includeWildType, setIncludeWildType] = useState(true);
	const [multiFasta, setMultiFasta] = useState("");
	const [csvText, setCsvText] = useState("name,sequence,ligand_smiles\n");

	const inputCls = `${control} text-sm`;
	const btnCls = `${button} text-sm`;
	const tabBtn = (active: boolean) =>
		`border border-line/60 rounded-lg px-2.5 py-1 max-md:min-h-10 text-sm cursor-pointer ${active ? "bg-line text-background font-bold" : "hover:bg-line/10"}`;

	const proteinChains = p.inputs
		.map((c, idx) => ({ chain: c, idx }))
		.filter((item) => item.chain.type === "protein");

	const preview: { jobs: BatchJobSpec[]; error: string } = useMemo(() => {
		if (tab === "mutations") {
			if (mutationSpec.trim() === "") return { jobs: [], error: "" };
			const baseChains = p.inputs.map((c) => ({
				id: c.id,
				type: c.type,
				sequence: c.sequence,
				...(c.copies ? { copies: c.copies } : {}),
				...(c.cyclic ? { cyclic: c.cyclic } : {}),
				...(c.ligandFormat ? { ligandFormat: c.ligandFormat } : {}),
				...(c.predictAffinity ? { predictAffinity: c.predictAffinity } : {}),
			}));
			const safeIdx = p.inputs[targetChainIdx]?.type === "protein" ? targetChainIdx : (proteinChains[0]?.idx ?? 0);
			if (!baseChains[safeIdx]) return { jobs: [], error: "" };
			const res = parseMutationScan({
				baseName: p.name || "mutant",
				chains: baseChains,
				targetChainIndex: safeIdx,
				spec: mutationSpec,
				includeWildType,
			});
			return res.ok ? { jobs: res.jobs, error: "" } : { jobs: [], error: res.message };
		}
		if (tab === "fasta") {
			const entries = parseFasta(multiFasta);
			return {
				jobs: entries.map((e, i) => ({
					name: e.name || `batch-${i + 1}`,
					chains: [{ id: "A", type: e.type, sequence: e.sequence }],
				})),
				error: "",
			};
		}
		const trimmedCsv = csvText.trim();
		if (trimmedCsv === "" || trimmedCsv.split(/\r?\n/).length < 2) return { jobs: [], error: "" };
		const res = parseBatchCsv(csvText);
		return res.ok ? { jobs: res.jobs, error: "" } : { jobs: [], error: res.message };
	}, [tab, p.inputs, targetChainIdx, proteinChains, mutationSpec, includeWildType, p.name, multiFasta, csvText]);

	const previewJobs = preview.jobs;

	const generateAlanineScan = () => {
		const target = p.inputs[targetChainIdx] ?? proteinChains[0]?.chain;
		if (!target) return;
		const limit = Math.min(target.sequence.length, 20);
		const muts: string[] = [];
		for (let i = 0; i < limit; i++) {
			const aa = target.sequence[i];
			if (aa !== "A") muts.push(`${aa}${i + 1}A`);
		}
		setMutationSpec(muts.join(", "));
	};

	const body = (
		<div className="flex flex-col gap-3 min-h-0 flex-1 overflow-y-auto text-sm">
			{!p.server.connection && (
				<div className="flex flex-row items-center justify-between gap-2 rounded border border-amber-400/60 px-2.5 py-1.5 text-xs">
					<span>Batch screening queues multiple jobs on your local fold-server.</span>
					<button
						type="button"
						className={btnCls}
						onClick={close}
					>
						Close
					</button>
				</div>
			)}

			<div className="flex flex-row flex-wrap gap-1.5 border-b border-line/30 pb-2">
				<button type="button" onClick={() => setTab("mutations")} className={tabBtn(tab === "mutations")}>
					Point-Mutation Scan
				</button>
				<button type="button" onClick={() => setTab("fasta")} className={tabBtn(tab === "fasta")}>
					Multi-FASTA Batch
				</button>
				<button type="button" onClick={() => setTab("csv")} className={tabBtn(tab === "csv")}>
					CSV / Ligand Screen
				</button>
			</div>

			{tab === "mutations" && (
				<div className="flex flex-col gap-2">
					{proteinChains.length === 0 ? (
						<p className="text-secondary-font-color">
							Add at least one protein chain in the main workbench first.
						</p>
					) : (
						<>
							<div className="flex flex-row flex-wrap items-center gap-2">
								<label className="flex items-center gap-1">
									Target chain:
									<select
										value={targetChainIdx}
										onChange={(e) => setTargetChainIdx(Number(e.target.value))}
										className={inputCls}
									>
										{proteinChains.map(({ chain, idx }) => (
											<option key={chain.id} value={idx}>
												Chain {chain.id} ({chain.sequence.length} aa)
											</option>
										))}
									</select>
								</label>
								<button type="button" onClick={generateAlanineScan} className={btnCls}>
									Fill Alanine scan (pos 1–20)
								</button>
								<label className="flex items-center gap-1 cursor-pointer">
									<input
										type="checkbox"
										checked={includeWildType}
										onChange={(e) => setIncludeWildType(e.target.checked)}
									/>
									Include WT
								</label>
							</div>
							<textarea
								rows={3}
								value={mutationSpec}
								onChange={(e) => setMutationSpec(e.target.value)}
								placeholder="Comma or newline separated: A12G, Y45A, K102E (or double mutant: A12G+Y45A)"
								className={`${inputCls} font-mono text-xs`}
							/>
						</>
					)}
				</div>
			)}

			{tab === "fasta" && (
				<div className="flex flex-col gap-2">
					<p className="text-xs text-secondary-font-color">
						Each FASTA entry will be queued as an independent folding job.
					</p>
					<textarea
						rows={5}
						value={multiFasta}
						onChange={(e) => setMultiFasta(e.target.value)}
						placeholder={">Variant_1\nMKTAYIAKQRQISFVKSHFS\n>Variant_2\nMKTAYIAKQRQIAFVKSHFS"}
						className={`${inputCls} font-mono text-xs`}
					/>
				</div>
			)}

			{tab === "csv" && (
				<div className="flex flex-col gap-2">
					<div className="flex flex-row flex-wrap items-center justify-between gap-2">
						<p className="text-xs text-secondary-font-color">
							Columns: <code>name,sequence[,ligand_smiles]</code> (automatically enables affinity when ligand is present).
						</p>
						<label className={`${btnCls} inline-flex items-center`}>
							Upload .csv
							<input
								type="file"
								accept=".csv,.txt"
								className="hidden"
								onChange={async (e) => {
									const file = e.target.files?.[0];
									if (file) setCsvText(await file.text());
									e.target.value = "";
								}}
							/>
						</label>
					</div>
					<textarea
						rows={5}
						value={csvText}
						onChange={(e) => setCsvText(e.target.value)}
						className={`${inputCls} font-mono text-xs`}
					/>
				</div>
			)}

			{preview.error && (
				<p role="alert" className="text-xs text-red-400">
					{preview.error}
				</p>
			)}

			<div className="flex flex-col gap-1 border border-line/30 rounded p-2 text-xs">
				<p className="font-semibold">
					Preview: {previewJobs.length} job{previewJobs.length === 1 ? "" : "s"} ready
				</p>
				{previewJobs.length > 0 && (
					<ul className="max-h-28 overflow-y-auto font-mono flex flex-col gap-0.5">
						{previewJobs.slice(0, 50).map((j, i) => (
							<li key={i} className="truncate">
								{i + 1}. {j.name} ({j.chains.length} entit{j.chains.length === 1 ? "y" : "ies"})
							</li>
						))}
						{previewJobs.length > 50 && <li>… and {previewJobs.length - 50} more</li>}
					</ul>
				)}
			</div>

			<div className="flex flex-row justify-end gap-2">
				<button type="button" onClick={close} className={btnCls}>
					Cancel
				</button>
				<button
					type="button"
					disabled={p.serverBusy || !p.server.connection || previewJobs.length === 0}
					onClick={() => p.submitBatchJobs(previewJobs)}
					className={`${primaryButton} text-sm`}
				>
					{p.serverBusy ? "Queueing..." : `Queue ${previewJobs.length} Job${previewJobs.length === 1 ? "" : "s"}`}
				</button>
			</div>
		</div>
	);

	return (
		<dialog
			ref={modalRef}
			onClick={onBackdropClick}
			className={`${dialogClass} w-[min(42rem,calc(100vw-2rem))]`}
		>
			<div className="flex flex-col max-h-[85vh] max-md:max-h-[calc(100dvh-1rem)] p-3 gap-3">
				<div className="flex flex-row justify-between items-center">
					<h2 className="text-xl font-bold">Batch Screening</h2>
					<button type="button" onClick={close} className={btnCls}>
						Close
					</button>
				</div>
				{body}
			</div>
		</dialog>
	);
}
