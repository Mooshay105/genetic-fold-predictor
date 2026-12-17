import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection } from "@/app/components/prose";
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
					records the exact versions fold-server installs. Check them before commercial use.
				</p>
				<ul className="list-disc pl-5 flex flex-col gap-1.5 text-secondary-font-color">
					<li>AlphaFold 3 weights and outputs are covered by separate DeepMind terms. The site only offers it to organizations marked as eligible.</li>
					<li>The terms of the OpenFold3 OpenBind-0 checkpoint are not yet confirmed.</li>
				</ul>
			</ProseSection>

			<ProseSection title="Data">
				<p>
					Structures and sequences imported from RCSB PDB and UniProt are subject to their own citation and licence terms, listed on
					the credits page.
				</p>
			</ProseSection>
		</PageShell>
	);
}
