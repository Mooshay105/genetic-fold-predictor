import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata: Metadata = publicPageMetadata("/pricing");

export default function PricingPage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Hosted plans">
				We’re planning two options for labs that want us to run their predictions. Neither plan is on sale yet.
			</PageIntro>

			<div className="grid gap-4 py-6 sm:grid-cols-2">
				<section className="flex flex-col gap-3 rounded-xl border border-line/40 p-5">
					<h2 className="text-2xl font-bold">Pro</h2>
					<p className="text-xl font-bold">$20 per month</p>
					<ul className="list-disc space-y-1 pl-5">
						<li>20 predictions in any rolling seven days</li>
						<li>Email support</li>
					</ul>
					<p className="text-sm text-secondary-font-color">We’re still deciding the currency and whether the price applies per organization or per user.</p>
				</section>
				<section className="flex flex-col gap-3 rounded-xl border border-line/40 p-5">
					<h2 className="text-2xl font-bold">Enterprise</h2>
					<p className="text-xl font-bold">Negotiated pricing</p>
					<p>We’ll agree on a prediction limit for your organization based on your lab’s needs.</p>
					<a className="mt-auto self-start underline" href="mailto:malcolm@malcolmjh.com?subject=Enterprise%20plans">
						Contact us about Enterprise
					</a>
				</section>
			</div>

			<ProseSection title="How the rolling allowance works">
				<p>
					Each prediction uses one slot for seven days. If you use five predictions at noon on Monday,
					those five slots become available seven days later. There’s no weekly reset.
				</p>
			</ProseSection>

			<ProseSection title="Using your own server">
				<p>
					Today you can connect a fold-server that you or your organization run. See the{" "}
					<Link href="/docs" className="underline">fold-server documentation</Link> for setup and data handling.
				</p>
			</ProseSection>
		</PageShell>
	);
}
