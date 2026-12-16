"use client";

import { useEffect, useRef, useState } from "react";
import { viewerControlSize } from "./ui";
import { Structure } from "@/utils/actions";
import { PLDDT_BANDS, detectUnitScalePlddt, plddtBandLabel } from "@/utils/confidence";
import { loadViewer } from "@/utils/viewer-loader";
import { distance3D } from "@/utils/structure-analysis";
import { ViewerStyle, toLigandMol3DStyle, toMol3DStyle } from "@/utils/viewer-style";

/** One highlighted residue or range in the 3D viewer. */
export type HighlightSelection = {
	chain: string;
	resi: number;
	/** Optional second residue (e.g. from clicking an off-diagonal PAE pair). */
	pairChain?: string;
	pairResi?: number;
};

/** One user-measured inter-atomic distance. */
export type DistanceMeasurement = {
	id: string;
	labelA: string;
	labelB: string;
	distance: number;
	posA: { x: number; y: number; z: number };
	posB: { x: number; y: number; z: number };
};

/** Optional superposed reference structure to overlay in 3D. */
export type OverlayStructure = {
	label: string;
	text: string;
	format: "pdb" | "cif";
	rmsd: number;
	tmScore: number;
};

type HoveredAtom = {
	chain: string;
	resn: string;
	resi: number;
	atom: string;
	plddt: number;
};

type MoleculeViewerProps = {
	/** Structure file to show. */
	structure: Structure;
	/** Canvas background colour. */
	background: string;
	/** Display settings. */
	viewerStyle: ViewerStyle;
	/** Chains currently hidden from view. */
	hiddenChains?: string[];
	/** Highlighted residue (or residue pair from PAE). */
	highlight?: HighlightSelection | null;
	/** Optional superposed reference structure overlay. */
	overlay?: OverlayStructure | null;
	/** Whether clicking atoms measures distances instead of selecting residues. */
	measureMode?: boolean;
	/** Active distance measurements. */
	measurements?: DistanceMeasurement[];
	/** Called when user clicks a residue in normal mode. */
	onSelectResidue?: (sel: HighlightSelection) => void;
	/** Called when user finishes measuring a distance between two atoms. */
	onAddMeasurement?: (measurement: DistanceMeasurement) => void;
	/** Receives the viewer once it exists and `undefined` when it goes away. */
	onViewer: (viewer: Mol3DViewer | undefined) => void;
	className?: string;
	/** Controls drawn in the viewer's top-left corner. */
	toolbar?: React.ReactNode;
	/** Short text drawn in the top-right corner, such as the model and run time. */
	status?: React.ReactNode;
	/** Called by the Stop button shown while measuring. */
	onStopMeasure?: () => void;
};

function applyStyles(
	viewer: Mol3DViewer,
	viewerStyle: ViewerStyle,
	unitScalePlddt: boolean,
	hiddenChains: string[],
	highlight: HighlightSelection | null | undefined,
	hasOverlay: boolean,
) {
	const hidden = new Set(hiddenChains);
	// Reset everything on model 0 (primary structure)
	viewer.setStyle({ model: 0 }, {});
	const visibleSel: Record<string, unknown> = { model: 0, hetflag: false };
	const ligandSel: Record<string, unknown> = { model: 0, hetflag: true };
	if (hidden.size > 0) {
		visibleSel.invert = false;
	}
	viewer.setStyle(visibleSel, toMol3DStyle(viewerStyle, unitScalePlddt));
	viewer.setStyle(ligandSel, toLigandMol3DStyle());

	for (const chain of hidden) {
		viewer.setStyle({ model: 0, chain }, {});
	}

	if (highlight) {
		viewer.addStyle(
			{ model: 0, chain: highlight.chain, resi: highlight.resi },
			{ stick: { radius: 0.25, color: "#ff2d95" }, sphere: { scale: 0.3, color: "#ff2d95" } },
		);
		if (highlight.pairChain && highlight.pairResi !== undefined) {
			viewer.addStyle(
				{ model: 0, chain: highlight.pairChain, resi: highlight.pairResi },
				{ stick: { radius: 0.25, color: "#22d3ee" }, sphere: { scale: 0.3, color: "#22d3ee" } },
			);
		}
	}

	if (hasOverlay) {
		viewer.setStyle(
			{ model: 1, hetflag: false },
			{ cartoon: { color: "#e879f9", opacity: 0.65 } },
		);
		viewer.setStyle(
			{ model: 1, hetflag: true },
			{ stick: { radius: 0.16, color: "#e879f9", opacity: 0.7 } },
		);
	}

	viewer.removeAllSurfaces();
	if (viewerStyle.surface) {
		viewer.addSurface("VDW", { opacity: 0.45, color: "#94a3b8" }, { model: 0, hetflag: false });
	}
}

function drawMeasurements(viewer: Mol3DViewer, measurements: DistanceMeasurement[]) {
	viewer.removeAllShapes();
	viewer.removeAllLabels();
	for (const m of measurements) {
		viewer.addLine({
			start: m.posA,
			end: m.posB,
			dashed: true,
			color: "#facc15",
			linewidth: 2,
		});
		viewer.addLabel(`${m.distance.toFixed(2)} Å`, {
			position: {
				x: (m.posA.x + m.posB.x) / 2,
				y: (m.posA.y + m.posB.y) / 2,
				z: (m.posA.z + m.posB.z) / 2,
			},
			fontSize: 12,
			fontColor: "#111111",
			backgroundColor: "#facc15",
			backgroundOpacity: 0.9,
		});
	}
}

export function MoleculeViewer(props: MoleculeViewerProps) {
	const [attempt, setAttempt] = useState(0);
	return <Viewer key={attempt} {...props} onRetry={() => setAttempt((n) => n + 1)} />;
}

const NO_HIDDEN_CHAINS: string[] = [];
const NO_MEASUREMENTS: DistanceMeasurement[] = [];

function Viewer({
	onRetry,
	structure,
	background,
	viewerStyle,
	hiddenChains = NO_HIDDEN_CHAINS,
	highlight = null,
	overlay = null,
	measureMode = false,
	measurements = NO_MEASUREMENTS,
	onSelectResidue,
	onAddMeasurement,
	onViewer,
	className,
	toolbar,
	status,
	onStopMeasure,
}: MoleculeViewerProps & { onRetry: () => void }) {
	const [failed, setFailure] = useState<"load" | "display" | null>(null);
	const [shown, setShown] = useState({ structure, overlay });
	const [ready, setReady] = useState(false);
	const containerRef = useRef<HTMLDivElement>(null);
	const viewerRef = useRef<Mol3DViewer>(undefined);
	const unitScaleRef = useRef(false);
	const styleRef = useRef(viewerStyle);
	const hiddenRef = useRef(hiddenChains);
	const highlightRef = useRef(highlight);
	const overlayRef = useRef(overlay);
	const measureModeRef = useRef(measureMode);
	const measurementsRef = useRef(measurements);
	const pendingAtomRef = useRef<Mol3DAtom | null>(null);
	const onSelectRef = useRef(onSelectResidue);
	const onMeasureRef = useRef(onAddMeasurement);
	const onViewerRef = useRef(onViewer);
	const [hovered, setHovered] = useState<HoveredAtom | null>(null);
	const [pendingLabel, setPendingLabel] = useState<string>("");
	if (!measureMode && pendingLabel) setPendingLabel("");
	if (shown.structure !== structure || shown.overlay !== overlay) {
		setShown({ structure, overlay });
		if (failed) setFailure(null);
		if (pendingLabel) setPendingLabel("");
		if (hovered) setHovered(null);
	}
	const [touchInteractive, setTouchInteractive] = useState(false);

	useEffect(() => {
		styleRef.current = viewerStyle;
		hiddenRef.current = hiddenChains;
		highlightRef.current = highlight;
		overlayRef.current = overlay;
		measureModeRef.current = measureMode;
		measurementsRef.current = measurements;
		onSelectRef.current = onSelectResidue;
		onMeasureRef.current = onAddMeasurement;
		onViewerRef.current = onViewer;
		if (!measureMode) {
			pendingAtomRef.current = null;
		}
	});

	useEffect(() => {
		const container = containerRef.current;
		if (!container || failed) return;
		const controller = new AbortController();
		let observer: ResizeObserver | undefined;
		unitScaleRef.current = detectUnitScalePlddt(structure.text, structure.format);
		pendingAtomRef.current = null;

		let phase: "load" | "display" = "load";
		loadViewer().then(($3Dmol) => {
			phase = "display";
			if (controller.signal.aborted) return;
			const viewer = $3Dmol.createViewer(container, { backgroundColor: background });
			viewerRef.current = viewer;
			viewer.addModel(structure.text, structure.format);
			if (overlayRef.current) {
				viewer.addModel(overlayRef.current.text, overlayRef.current.format);
			}
			applyStyles(
				viewer,
				styleRef.current,
				unitScaleRef.current,
				hiddenRef.current,
				highlightRef.current,
				Boolean(overlayRef.current),
			);
			drawMeasurements(viewer, measurementsRef.current);

			const scale = unitScaleRef.current ? 100 : 1;
			viewer.setHoverable(
				{ model: 0 },
				true,
				(atom) => {
					setHovered({
						chain: atom.chain ?? "A",
						resn: atom.resn ?? "?",
						resi: atom.resi ?? 0,
						atom: atom.atom ?? "",
						plddt: Math.max(0, Math.min(100, (atom.b ?? 0) * scale)),
					});
				},
				() => setHovered(null),
			);

			viewer.setClickable({ model: 0 }, true, (atom) => {
				const chain = atom.chain ?? "A";
				const resi = atom.resi ?? 0;
				setHovered({
					chain,
					resn: atom.resn ?? "?",
					resi,
					atom: atom.atom ?? "",
					plddt: Math.max(0, Math.min(100, (atom.b ?? 0) * scale)),
				});
				const label = `${chain}:${atom.resn ?? ""}${resi}.${atom.atom ?? ""}`;
				if (measureModeRef.current) {
					const first = pendingAtomRef.current;
					if (!first) {
						pendingAtomRef.current = atom;
						setPendingLabel(label);
					} else {
						const dist = distance3D([first.x, first.y, first.z], [atom.x, atom.y, atom.z]);
						const firstLabel = `${first.chain ?? "A"}:${first.resn ?? ""}${first.resi ?? 0}.${first.atom ?? ""}`;
						pendingAtomRef.current = null;
						setPendingLabel("");
						onMeasureRef.current?.({
							id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
							labelA: firstLabel,
							labelB: label,
							distance: dist,
							posA: { x: first.x, y: first.y, z: first.z },
							posB: { x: atom.x, y: atom.y, z: atom.z },
						});
					}
					return;
				}
				onSelectRef.current?.({ chain, resi });
			});

			viewer.zoomTo();
			viewer.spin(styleRef.current.spin ? "y" : false);
			viewer.render();
			onViewerRef.current(viewer);
			observer = new ResizeObserver(() => viewer.resize());
			observer.observe(container);
			setReady(true);
		}).catch(() => {
			if (!controller.signal.aborted) setFailure(phase);
		});

		return () => {
			controller.abort();
			observer?.disconnect();
			try {
				viewerRef.current?.spin(false);
				viewerRef.current?.clear();
			} catch {}
			viewerRef.current = undefined;
			container.innerHTML = "";
			onViewerRef.current(undefined);
		};
	}, [structure, background, overlay, failed]);

	useEffect(() => {
		const viewer = viewerRef.current;
		if (!viewer) return;
		applyStyles(
			viewer,
			viewerStyle,
			unitScaleRef.current,
			hiddenChains,
			highlight,
			Boolean(overlay),
		);
		drawMeasurements(viewer, measurements);
		viewer.spin(viewerStyle.spin ? "y" : false);
		viewer.render();
	}, [viewerStyle, hiddenChains, highlight, measurements, overlay]);

	useEffect(() => {
		const viewer = viewerRef.current;
		if (!viewer || !highlight) return;
		viewer.zoomTo({ model: 0, chain: highlight.chain, resi: highlight.resi }, 250);
	}, [highlight]);

	if (failed) return (
		<div className={className ?? "relative"}>
			<div role="alert" className="absolute inset-0 flex flex-col items-center justify-center gap-2 p-4 text-center">
				{failed === "load" ? "Could not download the 3D viewer." : "Could not display this file. Check the file format and WebGL support."}
				<button type="button" onClick={onRetry} className="underline cursor-pointer">Try again</button>
			</div>
		</div>
	);

	return (
		<div className={className ?? "relative"}>
			{!ready && <div role="status" className="absolute inset-0 grid place-items-center text-sm">Loading 3D viewer...</div>}
			<div
				ref={containerRef}
				className={`absolute inset-0 ${touchInteractive || measureMode ? "" : "max-md:pointer-events-none"}`}
			/>
			<div className="pointer-events-none absolute top-2 inset-x-2 z-10 flex flex-row flex-wrap items-start gap-2">
				{toolbar && <div className="pointer-events-auto flex flex-row flex-wrap gap-1.5">{toolbar}</div>}
				{measureMode && (
					<div className={`${viewerControlSize} pointer-events-auto flex items-center justify-between gap-2 max-sm:w-full rounded-lg bg-amber-400 pl-2.5 pr-1 py-1 text-black font-semibold`}>
						<span>{pendingLabel ? `From ${pendingLabel}: click a second atom` : "Measuring: click the first atom"}</span>
						{onStopMeasure && (
							<button
								type="button"
								onClick={onStopMeasure}
								className="rounded-md bg-black/15 hover:bg-black/25 px-2 py-0.5 max-md:min-h-8 cursor-pointer"
							>
								Stop
							</button>
						)}
					</div>
				)}
				<div className="ml-auto flex flex-col items-end gap-1 text-xs">
					{status && <div className="rounded bg-black/65 px-1.5 py-0.5 text-secondary-font-color">{status}</div>}
					{hovered && (
						<div className="rounded bg-black/75 px-2 py-1 text-white font-mono">
							{hovered.chain}:{hovered.resn} {hovered.resi} ({hovered.atom}) · pLDDT {hovered.plddt.toFixed(1)} (
							{plddtBandLabel(hovered.plddt)})
						</div>
					)}
				</div>
			</div>
			<div className="pointer-events-none absolute bottom-2 inset-x-2 z-10 flex flex-row flex-wrap items-end justify-between gap-2 text-[11px]">
				{viewerStyle.color === "plddt" && (
					<div className="flex flex-row flex-wrap gap-x-2 gap-y-1 rounded bg-black/70 px-2 py-1 text-white">
						<span className="font-semibold">pLDDT:</span>
						{PLDDT_BANDS.map((band) => {
							const shortLabel = band.label.match(/\(([^)]+)\)/)?.[1] ?? band.label;
							return (
								<span key={band.label} className="inline-flex items-center gap-1">
									<span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: band.color }} />
									<span className="sm:hidden">{shortLabel}</span>
									<span className="hidden sm:inline">{band.label}</span>
								</span>
							);
						})}
					</div>
				)}
				<div className="ml-auto flex flex-row flex-wrap items-end gap-1.5">
					{overlay && (
						<div className="rounded bg-black/75 px-2 py-1 text-fuchsia-300">
							Overlay: {overlay.label} · RMSD {overlay.rmsd.toFixed(2)} Å · TM-score {overlay.tmScore.toFixed(3)}
						</div>
					)}
					{!measureMode && (
						<button
							type="button"
							onClick={() => setTouchInteractive((v) => !v)}
							aria-pressed={touchInteractive}
							className="pointer-events-auto md:hidden rounded-lg border border-line/60 bg-background/85 px-2.5 py-1.5 min-h-9 text-xs font-semibold text-font-color hover:bg-line/15 cursor-pointer"
						>
							{touchInteractive ? "Done" : "Interact 3D"}
						</button>
					)}
				</div>
			</div>
		</div>
	);
}
