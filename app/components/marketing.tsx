"use client";

import { SignUpButton } from "@clerk/nextjs";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Logo } from "./icons";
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
		body: "Run Boltz-2 with NVIDIA MSA Search in the cloud, or route jobs to Boltz-2, Boltz-1, Chai-1, Protenix, OpenFold3, ESMFold, or AlphaFold3 on a fold-server you host.",
	},
	{
		title: "Inspect or design",
		body: "Colour by pLDDT, read the PAE map, superpose known PDBs, or generate new backbones and sequences with RFdiffusion, ProteinMPNN, and RFD4-Proteina.",
	},
];

/** What the workbench does beyond a single fold. */
const FEATURES = [
	{
		title: "Complexes, not only single chains",
		body: "Fold proteins, DNA, RNA and ligands together, with copies, cyclic peptides, modified residues, pocket constraints, and predicted binding affinity.",
	},
	{
		title: "Generative protein design",
		body: "Design de novo backbones with RFdiffusion, inverse-fold sequences with ProteinMPNN, or generate structures and sequences together with RFD4-Proteina, then fold to validate.",
	},
	{
		title: "Multi-engine fold-server on your GPU",
		body: "fold-server runs Boltz-2, Boltz-1, Chai-1, Protenix, OpenFold3, ESMFold, and AlphaFold3 on your own machine. It can set up several of them in separate venvs when you ask, and you share it safely across your organization.",
	},
	{
		title: "Screens and reproducible bundles",
		body: "Queue point-mutation scans, multi-FASTA batches, and CSV ligand screens, then download every run as a ZIP with ranked models, confidence scores, PAE, and exact settings.",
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
						<Logo size={96} />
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
			<header className="flex flex-row flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-8 py-3 pt-[max(0.75rem,env(safe-area-inset-top))] border-b-2 border-line">
				<Link href="/" className="flex flex-row items-center gap-2 font-bold text-lg">
					<Logo />
					Protein Fold Predictor
				</Link>
				<div className="ml-auto flex flex-row flex-wrap items-center gap-2">
					<Link href="/docs" className="rounded-lg px-2.5 py-1 hover:bg-line/10 inline-flex items-center max-md:min-h-10">
						Docs
					</Link>
					<AccountControls signedOutSettings={false} />
					<Link href="/workbench" className={`${primaryButton} hidden sm:inline-flex items-center`}>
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
							Fold proteins, DNA, RNA, and ligands with Boltz-2 in the cloud, or with more models on your own fold-server.
							Design new proteins with RFdiffusion, ProteinMPNN, and RFD4-Proteina. Free to try, no account needed.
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
				<Link href="/docs" className="underline hover:text-font-color">
					Docs
				</Link>
				<Link href="/credits" className="underline hover:text-font-color">
					Credits
				</Link>
				<Link href="/privacy" className="underline hover:text-font-color">
					Privacy
				</Link>
				<a
					href="https://github.com/Mooshay105/protein-fold-predictor"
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
