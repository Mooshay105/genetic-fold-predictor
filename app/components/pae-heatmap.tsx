"use client";

import { useEffect, useRef, useState } from "react";
import { ChainSummary, ParsedResidue } from "@/utils/confidence";
import { HighlightSelection } from "./molecule-viewer";

type PaeHeatmapProps = {
	/** N×N PAE matrix in Å. */
	matrix: number[][];
	/** Original total residue count (if `matrix` was downsampled). */
	paeSize?: number;
	/** Parsed residues for mapping matrix indices back to chain & residue number. */
	residues: ParsedResidue[];
	/** Per-chain summaries for drawing chain boundary dividers. */
	chains: ChainSummary[];
	/** Called when the user clicks a point on the PAE map to highlight both residues in 3D. */
	onSelectPair?: (sel: HighlightSelection) => void;
};

/** Maps a PAE value in Å (0..31.75) to an AlphaFold-style green-to-white RGB triple. */
function paeColorRgb(value: number): [number, number, number] {
	const clamped = Math.max(0, Math.min(31.75, value)) / 31.75;
	// 0 Å -> #004d26 (0, 77, 38), 31.75 Å -> #ffffff (255, 255, 255)
	const r = Math.round(clamped * 255);
	const g = Math.round(77 + clamped * (255 - 77));
	const b = Math.round(38 + clamped * (255 - 38));
	return [r, g, b];
}

export function PaeHeatmap({ matrix, paeSize, residues, chains, onSelectPair }: PaeHeatmapProps) {
	const canvasRef = useRef<HTMLCanvasElement>(null);
	const [hoverInfo, setHoverInfo] = useState<string>("Tap or hover to inspect expected position error (Å); tap to highlight pair in 3D.");
	const dim = matrix.length;
	const fullSize = paeSize ?? residues.length ?? dim;

	useEffect(() => {
		const canvas = canvasRef.current;
		if (!canvas || dim === 0) return;
		const ctx = canvas.getContext("2d");
		if (!ctx) return;

		canvas.width = dim;
		canvas.height = dim;
		const img = ctx.createImageData(dim, dim);
		for (let r = 0; r < dim; r++) {
			const row = matrix[r];
			for (let c = 0; c < dim; c++) {
				const [red, green, blue] = paeColorRgb(row?.[c] ?? 31.75);
				const idx = (r * dim + c) * 4;
				img.data[idx] = red;
				img.data[idx + 1] = green;
				img.data[idx + 2] = blue;
				img.data[idx + 3] = 255;
			}
		}
		ctx.putImageData(img, 0, 0);

		// Draw chain dividers
		if (chains.length > 1 && fullSize > 0) {
			ctx.strokeStyle = "rgba(0, 0, 0, 0.45)";
			ctx.lineWidth = Math.max(1, dim / 200);
			for (let i = 1; i < chains.length; i++) {
				const pos = (chains[i].startIndex / fullSize) * dim;
				ctx.beginPath();
				ctx.moveTo(pos, 0);
				ctx.lineTo(pos, dim);
				ctx.moveTo(0, pos);
				ctx.lineTo(dim, pos);
				ctx.stroke();
			}
		}
	}, [matrix, dim, chains, fullSize]);

	const mapEvent = (event: React.MouseEvent<HTMLCanvasElement>) => {
		const rect = event.currentTarget.getBoundingClientRect();
		const x = Math.max(0, Math.min(dim - 1, Math.floor(((event.clientX - rect.left) / rect.width) * dim)));
		const y = Math.max(0, Math.min(dim - 1, Math.floor(((event.clientY - rect.top) / rect.height) * dim)));
		const val = matrix[y]?.[x] ?? 0;
		const idxA = Math.min(residues.length - 1, Math.floor((y / dim) * fullSize));
		const idxB = Math.min(residues.length - 1, Math.floor((x / dim) * fullSize));
		const resA = residues[idxA];
		const resB = residues[idxB];
		return { val, resA, resB, y, x };
	};

	return (
		<div className="flex flex-col gap-2">
			<div className="flex flex-row items-start gap-3 flex-wrap">
				<canvas
					ref={canvasRef}
					onMouseMove={(e) => {
						const { val, resA, resB, y, x } = mapEvent(e);
						const labelA = resA ? `${resA.chain}:${resA.resName}${resA.resSeq}` : `#${y + 1}`;
						const labelB = resB ? `${resB.chain}:${resB.resName}${resB.resSeq}` : `#${x + 1}`;
						setHoverInfo(`Aligned ${labelA} vs Scored ${labelB} → ${val.toFixed(1)} Å`);
					}}
					onClick={(e) => {
						const { val, resA, resB, y, x } = mapEvent(e);
						const labelA = resA ? `${resA.chain}:${resA.resName}${resA.resSeq}` : `#${y + 1}`;
						const labelB = resB ? `${resB.chain}:${resB.resName}${resB.resSeq}` : `#${x + 1}`;
						setHoverInfo(`Aligned ${labelA} vs Scored ${labelB} → ${val.toFixed(1)} Å`);
						if (resA && onSelectPair) {
							onSelectPair({
								chain: resA.chain,
								resi: resA.resSeq,
								...(resB ? { pairChain: resB.chain, pairResi: resB.resSeq } : {}),
							});
						}
					}}
					className="w-48 h-48 border border-line/50 rounded cursor-crosshair [image-rendering:pixelated]"
					aria-label="Predicted Aligned Error (PAE) matrix"
				/>
				<div className="flex flex-col gap-1.5 text-xs flex-1 min-w-44">
					<p className="font-semibold">Predicted Aligned Error (PAE)</p>
					<p className="text-secondary-font-color">{hoverInfo}</p>
					<div className="flex flex-row items-center gap-2 mt-1">
						<span>0 Å (confident)</span>
						<span
							className="h-2.5 flex-1 rounded border border-line/30"
							style={{ background: "linear-gradient(90deg, #004d26 0%, #ffffff 100%)" }}
						/>
						<span>31.8 Å</span>
					</div>
					{chains.length > 1 && (
						<p className="text-secondary-font-color">
							Chains: {chains.map((c) => `${c.chain} (${c.length})`).join(" · ")}
						</p>
					)}
				</div>
			</div>
		</div>
	);
}
