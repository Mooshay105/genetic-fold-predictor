import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection, ReviewLinks } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata: Metadata = publicPageMetadata("/licences");

/** The repository's licence file. */
const LICENCE_URL = "https://github.com/Mooshay105/protein-fold-predictor/blob/main/LICENCE.md";

/** The repository's notes on each managed engine's version and licence. */
const MODEL_LICENCES_URL = "https://github.com/Mooshay105/protein-fold-predictor/blob/main/server/MODEL-LICENCES.md";

export default function LicencesPage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Licences">The licence of this site and fold-server, and where to find the terms of each model.</PageIntro>

			<ProseSection title="This site and fold-server">
				<p>
					Protein Fold Predictor and fold-server are licensed under the{" "}
					<a href={LICENCE_URL} target="_blank" rel="noreferrer" className="underline">
						GNU General Public License, version 3
					</a>
					.
				</p>
				<p>
					For released binaries, find the matching tag and source archive on the{" "}
					<a className="underline" href="https://github.com/Mooshay105/protein-fold-predictor/releases">release page</a>.
					Keep applicable licence and copyright notices. When you distribute modified versions, identify changes and
					provide corresponding source as the GPL requires. The GPL includes warranty and liability provisions subject to applicable law.
				</p>
				<p>Website access rules do not change your GPL rights. Third-party software, databases, weights and outputs may have different terms.</p>
			</ProseSection>

			<ProseSection title="Models">
				<p>
					Each engine fold-server can run has its own licence for code and weights, and some restrict commercial use or outputs.
					The{" "}
					<Link href="/credits" className="underline">
						credits page
					</Link>{" "}
					lists each model with links to its terms, and{" "}
					<a href={MODEL_LICENCES_URL} target="_blank" rel="noreferrer" className="underline">
						MODEL-LICENCES.md
					</a>{" "}
					records the exact versions fold-server installs. Check each version before use, including in teaching, sponsored projects and commercial research.
				</p>
				<ul className="list-disc pl-5 flex flex-col gap-1.5 text-secondary-font-color">
					<li>AlphaFold 3 weights and outputs are covered by separate DeepMind terms. An organisation setting cannot establish eligibility or replace permission from the rights holder.</li>
					<li><a className="underline" href="https://openbind.uk/news/blog-openbind-0-advancing-open-molecular-structure-prediction/">OpenBind’s release announcement</a> identifies Apache 2.0 for the OpenBind-0 weights. Check the notice supplied with the exact download before use.</li>
				</ul>
			</ProseSection>

			<ProseSection title="Data">
				<p>
					Structures and sequences imported from RCSB PDB and UniProt are subject to their own citation and licence terms, listed on
					the credits page.
				</p>
			</ProseSection>
			<ProseSection title="Operator checks">
				<p>Record the exact versions, source, notices and permissions for each installed component. Confirm redistribution and shared access rights before making a model available to a class or team. Leave any component with unresolved rights disabled.</p>
				<p>Names identify their respective projects. Listing a tool or institution does not imply endorsement. Check separate terms for screening software and its reference data before installation.</p>
			</ProseSection>
			<ReviewLinks />
		</PageShell>
	);
}
