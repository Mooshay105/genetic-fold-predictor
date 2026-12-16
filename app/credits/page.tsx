import type { Metadata } from "next";
import { pageMetadata } from "@/utils/site-url";
import { PageShell } from "../components/page-shell";

export const metadata: Metadata = pageMetadata("/credits", "Credits");

/** One project or service the site depends on. */
type Credit = {
	/** Project name. */
	name: string;
	/** Who makes it. */
	by: string;
	/** What it does for this site, in a few words. */
	role: string;
	/** Its home page. */
	url: string;
};

/** Everything the site is built on, grouped by what it does for the user. */
const CREDITS: { heading: string; intro: string; items: Credit[] }[] = [
	{
		heading: "Structure prediction",
		intro: "The models that turn sequences into 3D structures.",
		items: [
			{ name: "Boltz-2 & Boltz-1", by: "MIT and Recursion", role: "Default complex folding for proteins, DNA, RNA, ligands, and binding affinity", url: "https://github.com/jwohlwend/boltz" },
			{ name: "OpenFold3", by: "AlQuraishi Lab & OpenFold Consortium", role: "Open AlphaFold3-style complex prediction on fold-server", url: "https://github.com/aqlaboratory/openfold-3" },
			{ name: "Chai-1", by: "Chai Discovery (Apache 2.0)", role: "Local multi-modal folding for proteins, nucleic acids, and ligands", url: "https://github.com/chaidiscovery/chai-lab" },
			{ name: "Protenix", by: "ByteDance AML AI4Science (Apache 2.0)", role: "Open AlphaFold3 reproduction on local fold-server", url: "https://github.com/bytedance/Protenix" },
			{ name: "ESMFold", by: "Meta Fundamental AI Research", role: "Fast single-sequence language-model protein folding on local fold-server", url: "https://github.com/facebookresearch/esm" },
			{ name: "AlphaFold 3", by: "Google DeepMind", role: "Optional local runner on fold-server with approved DeepMind weights", url: "https://github.com/google-deepmind/alphafold3" },
			{ name: "NVIDIA BioNeMo", by: "NVIDIA", role: "Cloud hosting for Boltz-2, MSA Search, and protein design NIMs", url: "https://www.nvidia.com/en-us/clara/bionemo/" },
			{ name: "ColabFold MMseqs2", by: "Steinegger and Mirdita labs", role: "Builds multiple sequence alignments", url: "https://colabfold.mmseqs.com" },
		],
	},
	{
		heading: "Protein design",
		intro: "Generative models for creating new backbones and sequences.",
		items: [
			{ name: "RFdiffusion", by: "Institute for Protein Design (UW)", role: "De novo backbone generation, motif scaffolding, and binder design", url: "https://github.com/RosettaCommons/RFdiffusion" },
			{ name: "ProteinMPNN", by: "Institute for Protein Design (UW)", role: "Inverse folding to design sequences for 3D protein backbones", url: "https://github.com/dauparas/ProteinMPNN" },
			{ name: "RFD4-Proteina", by: "Institute for Protein Design & NVIDIA", role: "Joint all-atom protein structure and sequence co-design", url: "https://build.nvidia.com/explore/biology" },
		],
	},
	{
		heading: "Data",
		intro: "Where known proteins and structures come from.",
		items: [
			{ name: "UniProt", by: "The UniProt Consortium, CC BY 4.0", role: "Protein search and sequences", url: "https://www.uniprot.org" },
			{ name: "RCSB Protein Data Bank", by: "RCSB PDB", role: "Experimental structures to import and compare against", url: "https://www.rcsb.org" },
		],
	},
	{
		heading: "Software",
		intro: "What the site itself is made of.",
		items: [
			{ name: "3Dmol.js", by: "University of Pittsburgh", role: "The 3D viewer", url: "https://3dmol.csb.pitt.edu" },
			{ name: "Next.js", by: "Vercel", role: "The web framework", url: "https://nextjs.org" },
			{ name: "React", by: "Meta", role: "The interface library", url: "https://react.dev" },
			{ name: "Tailwind CSS", by: "Tailwind Labs", role: "Styling", url: "https://tailwindcss.com" },
			{ name: "Bun", by: "Oven, Anthropic", role: "Runs the build and fold-server", url: "https://bun.sh" },
			{ name: "Clerk", by: "Clerk Inc", role: "Accounts and organizations", url: "https://clerk.com" },
			{ name: "Vercel", by: "Vercel", role: "Hosting", url: "https://vercel.com" },
			{ name: "PostHog", by: "PostHog Inc", role: "Counts visits, with your consent", url: "https://posthog.com" },
		],
	},
	{
		heading: "Fonts",
		intro: "The typefaces you can pick in Settings.",
		items: [
			{ name: "Comic Neue", by: "Craig Rozynski", role: "The default font", url: "https://comicneue.com" },
			{ name: "Atkinson Hyperlegible", by: "Braille Institute", role: "The low-vision font", url: "https://www.brailleinstitute.org/freefont" },
			{ name: "Roboto", by: "Google", role: "The compact font", url: "https://fonts.google.com/specimen/Roboto" },
		],
	},
];

export default function Credits() {
	return (
		<PageShell>
			<div className="flex flex-col gap-3 pb-8 border-b-2 border-line">
				<h1 className="text-4xl sm:text-5xl font-bold">Credits</h1>
				<p className="text-lg text-secondary-font-color max-w-[36rem]">
					Protein Fold Predictor is free software under the GPL 3.0. It stands on the work of these projects, labs and
					people.
				</p>
			</div>
			{CREDITS.map((section) => (
				<section key={section.heading} className="grid gap-4 py-8 border-b border-line/25 last:border-b-0 md:grid-cols-[14rem_minmax(0,1fr)]">
					<div>
						<h2 className="text-2xl font-bold">{section.heading}</h2>
						<p className="text-secondary-font-color">{section.intro}</p>
					</div>
					<ul className="grid gap-x-8 gap-y-5 sm:grid-cols-2">
						{section.items.map((item) => (
							<li key={item.name} className="border-l-2 border-line pl-3 flex flex-col">
								<a href={item.url} target="_blank" rel="noreferrer" className="font-bold text-lg underline decoration-line/30 underline-offset-4 hover:decoration-line">
									{item.name}
								</a>
								<span className="text-secondary-font-color text-sm">{item.by}</span>
								<span>{item.role}</span>
							</li>
						))}
					</ul>
				</section>
			))}
		</PageShell>
	);
}
