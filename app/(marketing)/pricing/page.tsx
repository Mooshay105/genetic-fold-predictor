import type { Metadata } from "next";
import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata: Metadata = publicPageMetadata("/pricing");

export default function PricingPage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Hosted plans">
				These plans are proposed. Hosted predictions are not yet available for purchase.
			</PageIntro>

			<ProseSection title="Pro">
				<p className="text-2xl font-bold">$20 per month</p>
				<p>Includes 20 predictions in any rolling seven-day period and email support.</p>
				<p>Currency and billing unit are still under review.</p>
			</ProseSection>

			<ProseSection title="Enterprise">
				<p>Pricing is negotiated. Prediction limits are set individually for each organization.</p>
				<p>
					<a className="underline" href="mailto:malcolm@malcolmjh.com?subject=Enterprise%20plans">
						Contact us
					</a>{" "}
					to discuss your organization&apos;s requirements.
				</p>
			</ProseSection>
		</PageShell>
	);
}
