import type { Metadata } from "next";
import { ThemedPage } from "../components/themed-page";

export const metadata: Metadata = {
	title: "Credits - Genetic Fold Predictor",
};

/** Software and services the app is built on, grouped by section. */
const CREDITS: { heading: string; items: { name: string; by: string }[] }[] = [
	{
		heading: "Tech",
		items: [
			{ name: "Next.js", by: "By Vercel" },
			{ name: "Vercel", by: "By Vercel" },
			{ name: "React", by: "By Meta" },
			{ name: "Tailwind", by: "By Tailwind Labs" },
			{ name: "Bun", by: "By Oven/Anthropic" },
			{ name: "3Dmol.js", by: "By the University of Pittsburgh" },
			{ name: "Clerk", by: "By Clerk Inc" },
		],
	},
	{
		heading: "Predictor",
		items: [
			{ name: "Boltz-2", by: "By MIT and Recursion" },
			{ name: "OpenFold", by: "By AlQuraishi Lab at Columbia University" },
			{ name: "NVIDIA BioNeMo", by: "By Nvidia Corp" },
		],
	},
];

export default function Credits() {
	return (
		<ThemedPage title="Credits">
			<h1 className="text-2xl font-bold mt-4 text-center">Credits</h1>
			{CREDITS.map((section) => (
				<section key={section.heading} className="mt-4">
					<h2 className="text-xl font-bold text-center">{section.heading}</h2>
					<ul className="flex flex-row flex-wrap justify-center text-center gap-x-8 gap-y-2 mt-1">
						{section.items.map((item) => (
							<li key={item.name} className="flex flex-col">
								<span className="font-bold">{item.name}</span>
								<span className="text-secondary-font-color">{item.by}</span>
							</li>
						))}
					</ul>
				</section>
			))}
			<section className="mt-4">
				<h2 className="text-xl font-bold text-center">Data</h2>
				<p className="text-center">
					Protein search results and sequences come from{" "}
					<a href="https://www.uniprot.org" target="_blank" rel="noreferrer" className="underline">
						UniProt
					</a>{" "}
					(The UniProt Consortium), used under the{" "}
					<a
						href="https://creativecommons.org/licenses/by/4.0/"
						target="_blank"
						rel="noreferrer"
						className="underline"
					>
						CC BY 4.0
					</a>{" "}
					licence.
				</p>
			</section>
		</ThemedPage>
	);
}
