import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata: Metadata = publicPageMetadata("/acceptable-use");

export default function AcceptableUsePage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Acceptable use">A placeholder for the rules on what Protein Fold Predictor and fold-server may be used for. No policy is in effect from this page yet.</PageIntro>

			<ProseSection title="What this policy will cover">
				<ul className="list-disc pl-5 flex flex-col gap-1.5">
					<li>Biosecurity: work that could help create or enhance biological or chemical weapons, toxins or pathogens.</li>
					<li>Respecting each model&apos;s licence, including limits on commercial use and on use of outputs.</li>
					<li>Not attacking, overloading or trying to get around the access controls of the site or of fold-servers.</li>
					<li>Sharing access tokens and connection links only with people allowed to use them.</li>
					<li>How breaches are reported and what happens to accounts that break the policy.</li>
				</ul>
			</ProseSection>

			<ProseSection title="Related pages">
				<p>
					See the{" "}
					<Link href="/terms" className="underline">
						terms of use
					</Link>
					,{" "}
					<Link href="/licences" className="underline">
						licences
					</Link>{" "}
					and{" "}
					<Link href="/security" className="underline">
						security
					</Link>{" "}
					pages.
				</p>
			</ProseSection>
		</PageShell>
	);
}
