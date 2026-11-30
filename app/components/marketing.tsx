"use client";

import { SignUpButton } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, useState } from "react";
import { HelixMark } from "./icons";
import { MoleculeViewer } from "./molecule-viewer";
import { AccountControls } from "./site-header";
import { button, primaryButton } from "./ui";
import { Structure } from "@/utils/actions";
import { fetchPdbStructure } from "@/utils/pdb";
import { VIEWER_BACKGROUND, ViewerStyle } from "@/utils/viewer-style";

/** How the hero structure is drawn: a rainbow from the first residue to the last, turning slowly. */
const HERO_STYLE: ViewerStyle = { representation: "cartoon", color: "spectrum", spin: true, surface: false };

/** The three things a visitor does, in the order they do them. */
const STEPS = [
	{
		title: "Add your chains",
		body: "Paste a sequence or a FASTA file, search UniProt by name, or pull every chain out of a PDB entry.",
	},
	{
		title: "Press Predict",
		body: "Boltz-2 or OpenFold3 runs on NVIDIA's hosted API. Jobs too big for it, or that must stay private, run on a fold-server you host.",
	},
	{
		title: "Check how sure it is",
		body: "Colour by pLDDT, read the PAE map, superpose a known structure and measure distances between atoms.",
	},
];

/** What the workbench does beyond a single fold. */
const FEATURES = [
	{
		title: "Complexes, not only single chains",
		body: "Fold proteins, DNA, RNA and ligands together, with copies, cyclic peptides, modified residues and predicted binding affinity.",
	},
	{
		title: "Your lab's own GPU",
		body: "fold-server is a small program that runs Boltz on your own machine. Share it with your organization; members get access without ever seeing its key.",
	},
	{
		title: "Screens in one go",
		body: "Point-mutation scans, multi-FASTA batches and CSV ligand screens each queue as separate jobs and export their metrics as a table.",
	},
	{
		title: "Results you can reproduce",
		body: "Every run downloads as one bundle: all ranked models, confidence scores, the PAE matrix, the Boltz input and the exact settings used.",
	},
];

function HeroStructure() {
	const [structure, setStructure] = useState<Structure | null>(null);

	useEffect(() => {
		const controller = new AbortController();
		fetchPdbStructure("1UBQ", controller.signal)
			.then((result) => setStructure({ text: result.text, format: result.format }))
			.catch(() => {});
		return () => controller.abort();
	}, []);

	return (
		<figure className="flex flex-col gap-2">
			<div className="relative aspect-square w-full rounded-3xl border-2 border-line overflow-hidden">
				{structure ? (
					<MoleculeViewer
						structure={structure}
						background={VIEWER_BACKGROUND}
						viewerStyle={HERO_STYLE}
						onViewer={() => {}}
						className="absolute inset-0"
					/>
				) : (
					<div className="absolute inset-0 flex items-center justify-center text-secondary-font-color/40">
						<HelixMark size={96} />
					</div>
				)}
			</div>
			<figcaption className="text-secondary-font-color text-sm">
				Ubiquitin (PDB 1UBQ), 76 residues, coloured from start to end. Drag it to turn it.
			</figcaption>
		</figure>
	);
}

export function Marketing() {
	return (
		<div className="min-h-dvh flex flex-col">
			<header className="flex flex-row flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-8 py-3 border-b-2 border-line">
				<Link href="/" className="flex flex-row items-center gap-2 font-bold text-lg">
					<HelixMark />
					Genetic Fold Predictor
				</Link>
				<div className="ml-auto flex flex-row flex-wrap items-center gap-2">
					<AccountControls signedOutSettings={false} />
					<Link href="/workbench" className={primaryButton}>
						Try it without an account
					</Link>
				</div>
			</header>

			<main className="flex-1">
				<section className="max-w-6xl mx-auto px-4 sm:px-8 py-12 md:py-20 grid gap-10 md:grid-cols-[1.1fr_1fr] items-center">
					<div className="flex flex-col gap-6">
						<h1 className="text-5xl sm:text-6xl lg:text-7xl font-bold leading-[0.95] tracking-tight">
							Type the letters.
							<br />
							See the shape.
						</h1>
						<p className="text-lg sm:text-xl text-secondary-font-color max-w-[34rem]">
							Paste a protein, DNA or RNA sequence and get its predicted 3D structure in a few minutes, from Boltz-2 or
							OpenFold3. Free to try, no account needed.
						</p>
						<div className="flex flex-row flex-wrap gap-3">
							<Link href="/workbench" className={`${primaryButton} text-lg px-5 py-2.5`}>
								Try it without an account
							</Link>
							<SignUpButton mode="modal">
								<button type="button" className={`${button} text-lg px-5 py-2.5`}>
									Create a free account
								</button>
							</SignUpButton>
						</div>
						<p className="text-secondary-font-color text-sm max-w-[34rem]">
							An account adds a guided start, settings that follow you between devices, and your lab&apos;s shared fold
							servers.
						</p>
					</div>
					<HeroStructure />
				</section>

				<section className="border-t-2 border-line">
					<div className="max-w-6xl mx-auto px-4 sm:px-8 py-12 flex flex-col gap-8">
						<h2 className="text-3xl font-bold">How it works</h2>
						<ol className="grid gap-8 md:grid-cols-3">
							{STEPS.map((step, index) => (
								<li key={step.title} className="flex flex-col gap-2">
									<span
										aria-hidden
										className="w-10 h-10 rounded-full border-2 border-line flex items-center justify-center text-lg font-bold"
									>
										{index + 1}
									</span>
									<h3 className="text-xl font-bold">{step.title}</h3>
									<p className="text-secondary-font-color max-w-[30rem]">{step.body}</p>
								</li>
							))}
						</ol>
					</div>
				</section>

				<section className="border-t-2 border-line">
					<div className="max-w-6xl mx-auto px-4 sm:px-8 py-12 grid gap-10 md:grid-cols-[1fr_2fr]">
						<h2 className="text-3xl font-bold">Built for real lab work</h2>
						<dl className="grid gap-x-10 gap-y-8 sm:grid-cols-2">
							{FEATURES.map((feature) => (
								<div key={feature.title} className="border-l-2 border-line pl-4 flex flex-col gap-1">
									<dt className="text-lg font-bold">{feature.title}</dt>
									<dd className="text-secondary-font-color">{feature.body}</dd>
								</div>
							))}
						</dl>
					</div>
				</section>

				<section className="border-t-2 border-line bg-line text-background">
					<div className="max-w-6xl mx-auto px-4 sm:px-8 py-12 flex flex-col sm:flex-row sm:items-center gap-6">
						<p className="text-3xl sm:text-4xl font-bold flex-1">Fold something now.</p>
						<Link
							href="/workbench"
							className="self-start sm:self-auto rounded-lg px-5 py-2.5 text-lg font-bold bg-background text-font-color hover:bg-background/85"
						>
							Try it without an account
						</Link>
					</div>
				</section>
			</main>

			<footer className="max-w-6xl w-full mx-auto px-4 sm:px-8 py-6 flex flex-row flex-wrap gap-x-6 gap-y-2 text-secondary-font-color text-sm">
				<Link href="/credits" className="underline hover:text-font-color">
					Credits
				</Link>
				<a
					href="https://github.com/Mooshay105/genetic-fold-predictor"
					target="_blank"
					rel="noreferrer"
					className="underline hover:text-font-color"
				>
					Source code
				</a>
				<span>Free software under the GPL 3.0.</span>
			</footer>
		</div>
	);
}
