import type { Metadata } from "next";
import Link from "next/link";
import { ProPrice } from "./pro-price";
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
					<ProPrice />
					<ul className="list-disc space-y-1 pl-5">
						<li>Prediction cost plus a 50% markup</li>
						<li>No weekly prediction limit</li>
						<li>Set a monthly spending cap</li>
						<li>Email support</li>
					</ul>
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

			<ProseSection title="How Pro usage charges work">
				<p>
					We’ll show you an estimate before you submit a prediction. Your organization pays the monthly base fee
					plus the cost of each hosted prediction with a 50% markup. We won’t charge for predictions that fail
					because of a problem on our servers.
				</p>
			</ProseSection>

			<ProseSection title="Using your own server">
				<p>
					You can connect your own fold-server without a subscription or prediction charges from us. See the{" "}
					<Link href="/docs" className="underline">fold-server documentation</Link> for setup and data handling.
				</p>
			</ProseSection>
		</PageShell>
	);
}
