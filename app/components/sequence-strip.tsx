"use client";

import { useState } from "react";
import { ChainSummary, ParsedResidue, plddtColor } from "@/utils/confidence";
import { HighlightSelection } from "./molecule-viewer";

type SequenceStripProps = {
	residues: ParsedResidue[];
	chains: ChainSummary[];
	hiddenChains: string[];
	highlight: HighlightSelection | null;
	onToggleChain: (chain: string) => void;
	onSelectResidue: (sel: HighlightSelection) => void;
};

export function SequenceStrip({
	residues,
	chains,
	hiddenChains,
	highlight,
	onToggleChain,
	onSelectResidue,
}: SequenceStripProps) {
	const [selectedChain, setSelectedChain] = useState<string>("");
	const activeChain =
		chains.some((c) => c.chain === selectedChain) ? selectedChain : (chains[0]?.chain ?? "");
	const chainResidues = residues.filter((r) => r.chain === activeChain);
	const hidden = new Set(hiddenChains);
	const highlightedResidue = highlight
		? residues.find((r) => r.chain === highlight.chain && r.resSeq === highlight.resi)
		: undefined;

	if (chains.length === 0) {
		return <p className="text-xs text-secondary-font-color">No residues parsed from structure.</p>;
	}

	return (
		<div className="flex flex-col gap-2">
			<div className="flex flex-row flex-wrap gap-1.5 items-center text-xs">
				{chains.map((c) => {
					const isHidden = hidden.has(c.chain);
					const isActive = c.chain === activeChain;
					return (
						<div
							key={c.chain}
							className={`inline-flex items-center rounded border ${isActive ? "border-line font-semibold" : "border-line/40"} overflow-hidden`}
						>
							<button
								type="button"
								onClick={() => setSelectedChain(c.chain)}
								className="px-2 py-0.5 max-md:min-h-9 max-md:px-2.5 hover:bg-line/10 cursor-pointer"
							>
								Chain {c.chain} ({c.isLigand ? "ligand" : `${c.length} res`}) · {c.meanPlddt.toFixed(0)}
							</button>
							<button
								type="button"
								onClick={() => onToggleChain(c.chain)}
								title={isHidden ? `Show chain ${c.chain}` : `Hide chain ${c.chain}`}
								className={`px-1.5 py-0.5 max-md:min-h-9 max-md:px-2.5 border-l border-line/30 hover:bg-line/10 cursor-pointer ${isHidden ? "opacity-40 line-through" : ""}`}
							>
								{isHidden ? "Off" : "On"}
							</button>
						</div>
					);
				})}
			</div>

			{highlightedResidue && (
				<p className="text-xs font-mono text-secondary-font-color">
					Selected: {highlightedResidue.chain}:{highlightedResidue.resName} {highlightedResidue.resSeq} · pLDDT{" "}
					{highlightedResidue.plddt.toFixed(1)}
				</p>
			)}

			<div className="flex flex-row flex-wrap gap-0.5 max-h-28 overflow-y-auto p-1 rounded border border-line/30 font-mono text-[11px]">
				{chainResidues.map((res) => {
					const isHighlighted = highlight?.chain === res.chain && highlight?.resi === res.resSeq;
					return (
						<button
							key={`${res.chain}:${res.resSeq}:${res.resName}`}
							type="button"
							onClick={() => onSelectResidue({ chain: res.chain, resi: res.resSeq })}
							title={`${res.chain}:${res.resName} ${res.resSeq} · pLDDT ${res.plddt.toFixed(1)}`}
							style={{ backgroundColor: plddtColor(res.plddt), color: res.plddt >= 70 && res.plddt < 90 ? "#0f172a" : res.plddt >= 50 && res.plddt < 70 ? "#111827" : "#ffffff" }}
							className={`w-5 h-5 max-md:w-7 max-md:h-7 rounded-xs flex items-center justify-center cursor-pointer ${isHighlighted ? "ring-2 ring-pink-500 font-bold" : "opacity-90 hover:opacity-100"}`}
						>
							{res.isHet ? res.resName.slice(0, 2) : res.letter}
						</button>
					);
				})}
			</div>
		</div>
	);
}
