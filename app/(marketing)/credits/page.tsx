import type { Metadata } from "next";
import { publicPageMetadata } from "@/utils/site-url";
import { PageShell } from "@/app/components/page-shell";

export const metadata: Metadata = publicPageMetadata("/credits");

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

const BOLTZ = "https://github.com/jwohlwend/boltz/tree/v2.2.1";
const CHAI = "https://github.com/chaidiscovery/chai-lab/tree/v0.6.1";
const PROTENIX = "https://github.com/bytedance/Protenix/tree/v1.1.0";
const AF3 = "https://github.com/google-deepmind/alphafold3";

const MODELS = [
	{ name: "Boltz-2", by: "MIT and Recursion", code: "MIT", source: BOLTZ, weights: "MIT", terms: "https://huggingface.co/boltz-community/boltz-2" },
	{ name: "Boltz-1", by: "MIT", code: "MIT", source: BOLTZ, weights: "MIT", terms: "https://huggingface.co/boltz-community/boltz-1" },
	{ name: "Chai-1", by: "Chai Discovery", code: "Apache 2.0", source: CHAI, weights: "Apache 2.0", terms: CHAI },
	{ name: "Protenix v1.1.0", by: "ByteDance", code: "Apache 2.0", source: PROTENIX, weights: "Apache 2.0 (v1 only)", terms: PROTENIX },
	{
		name: "OpenFold3", by: "AlQuraishi Lab and OpenFold Consortium", code: "Apache 2.0",
		source: "https://github.com/aqlaboratory/openfold-3/tree/0.5.1", weights: "OpenBind-0 under Apache 2.0 per OpenBind",
		terms: "https://openbind.uk/news/blog-openbind-0-advancing-open-molecular-structure-prediction/", note: "Check the notice supplied with your checkpoint before use.",
	},
	{
		name: "ESMFold", by: "Meta Fundamental AI Research", code: "MIT", source: "https://github.com/facebookresearch/esm",
		weights: "MIT", terms: "https://huggingface.co/facebook/esmfold_v1/tree/75a3841ee059df2bf4d56688166c8fb459ddd97a",
	},
	{
		name: "AlphaFold 3", by: "Google DeepMind", code: "Apache 2.0 (current source)", source: AF3,
		weights: "DeepMind terms for weights and outputs", terms: AF3 + "/blob/main/WEIGHTS_TERMS_OF_USE.md",
		note: "Eligible non-commercial use only. Organizations must obtain their own approved weights.",
	},
];

const CREDITS: { heading: string; intro: string; items: Credit[] }[] = [
	{
		heading: "Software",
		intro: "What the site itself is made of.",
		items: [
			{ name: "ColabFold / MMseqs2", by: "Steinegger and Mirdita labs", role: "Optional self-hosted sequence alignment", url: "https://github.com/sokrypton/ColabFold" },
			{ name: "Transformers", by: "Hugging Face", role: "ESMFold implementation under Apache 2.0", url: "https://github.com/huggingface/transformers/tree/v4.57.6" },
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
			{ name: "Comic Neue", by: "Craig Rozynski", role: "The default font", url: "https://fonts.google.com/specimen/Comic+Neue" },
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
					Protein Fold Predictor is distributed under GPL 3.0. The models, weights and data you use have their own terms.
				</p>
			</div>
			<section className="py-8 border-b border-line/25">
				<h2 className="text-2xl font-bold">Model licences</h2>
				<p className="mt-1 mb-5 text-secondary-font-color">Check the terms for the specific version and weights on your fold-server.</p>
				<ul className="grid gap-x-8 gap-y-6 sm:grid-cols-2">
					{MODELS.map((model) => (
						<li key={model.name} className="border-l-2 border-line pl-3">
							<h3 className="text-lg font-bold">{model.name}</h3>
							<p className="text-sm text-secondary-font-color">{model.by}</p>
							<dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
								<dt>Code</dt>
								<dd><a className="underline underline-offset-4" href={model.source}>{model.code}</a></dd>
								<dt>Weights</dt>
								<dd><a className="underline underline-offset-4" href={model.terms}>{model.weights}</a></dd>
							</dl>
							{model.note && <p className="mt-2 font-semibold">{model.note}</p>}
						</li>
					))}
				</ul>
			</section>
			<section className="grid gap-4 py-8 border-b border-line/25 md:grid-cols-[14rem_minmax(0,1fr)]">
				<h2 className="text-2xl font-bold">Data attribution</h2>
				<div className="grid gap-4 [&_a]:underline [&_a]:underline-offset-4">
					<p>
						The worldwide Protein Data Bank releases PDB archive data under <a href="https://creativecommons.org/publicdomain/zero/1.0/">CC0 1.0</a>.{" "}
						<a href="https://www.rcsb.org/pages/policies">RCSB PDB asks</a> that you cite <a href="https://www.rcsb.org/">RCSB.org</a> and
						H. M. Berman et al., <a href="https://pmc.ncbi.nlm.nih.gov/articles/PMC102472/">The Protein Data Bank</a>, Nucleic Acids Research 28, 235–242 (2000).
						Include each PDB ID and its primary publication. For unpublished entries, cite the authors, year, title, PDB ID and entry DOI.
					</p>
					<p>
						Protein records and sequences come from <a href="https://www.uniprot.org/">UniProt</a>, © The UniProt Consortium.{" "}
						<a href="https://www.uniprot.org/help/license">Copyrightable database content</a> is licensed under{" "}
						<a href="https://creativecommons.org/licenses/by/4.0/">CC BY 4.0</a>. When reusing records, credit the Consortium,
						link to the accession and licence, and identify your changes.
					</p>
				</div>
			</section>
			<section className="grid gap-4 py-8 border-b border-line/25 md:grid-cols-[14rem_minmax(0,1fr)]">
				<h2 className="text-2xl font-bold">Apache notices</h2>
				<div className="grid gap-2">
					<p>AlphaFold 3 source code © 2024 DeepMind Technologies Limited.</p>
					<p>
						The projects marked Apache 2.0 are licensed under the{" "}
						<a className="underline underline-offset-4" href="https://www.apache.org/licenses/LICENSE-2.0">Apache License, Version 2.0</a>.
						The licence provides the software “AS IS”, without warranties or conditions of any kind.
						When redistributing it, include the licence, retain applicable attribution notices and mark modified files.
					</p>
				</div>
			</section>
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
