import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata: Metadata = publicPageMetadata("/terms");

export default function TermsPage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Terms of use">A placeholder for the terms that will govern use of Protein Fold Predictor. No terms are in effect from this page yet.</PageIntro>

			<ProseSection title="What these terms will cover">
				<ul className="list-disc pl-5 flex flex-col gap-1.5">
					<li>Who may create an account and use the workbench, alone or as part of an organization.</li>
					<li>The split of responsibility between this site and the fold-servers that users and organizations host themselves.</li>
					<li>Paid plans, once they exist.</li>
					<li>Model licences, which come from each model&apos;s authors and apply on their own terms.</li>
					<li>
						The{" "}
						<Link href="/acceptable-use" className="underline">
							acceptable use policy
						</Link>
						.
					</li>
				</ul>
			</ProseSection>

			<ProseSection title="Facts that already apply">
				<ul className="list-disc pl-5 flex flex-col gap-1.5">
					<li>
						The software is free software under the GPL 3.0; see{" "}
						<Link href="/licences" className="underline">
							licences
						</Link>
						.
					</li>
					<li>
						What the site collects is described on the{" "}
						<Link href="/privacy" className="underline">
							privacy page
						</Link>
						.
					</li>
				</ul>
			</ProseSection>
		</PageShell>
	);
}
