import Link from "next/link";
import { PageShell } from "@/app/components/page-shell";
import { publicPageMetadata } from "@/utils/site-url";
import { button, primaryButton } from "@/app/components/ui";

export const metadata = publicPageMetadata("/support");

export default function SupportPage() {
	return (
		<PageShell>
			<article className="mx-auto flex max-w-2xl flex-col gap-7 py-5 leading-relaxed">
				<h1 className="text-3xl font-bold">Support and feedback</h1>
				<section>
					<h2 className="mb-2 text-xl font-bold">Getting started</h2>
					<p>Open the <Link className="underline" href="/app">workbench</Link> and choose Take the tour from Help.
						You can view earlier results in Jobs and history. New predictions are paused until screening is available.</p>
					<p className="mt-2">Missing a shared server? Check that you selected the right organization and ask its administrator to confirm your access.</p>
				</section>
				<section id="billing">
					<h2 className="mb-2 text-xl font-bold">Checking a bill</h2>
					<p>Organization administrators can open <Link className="underline" href="/app/billing">Billing</Link> to check the usage cap.
						It includes markup. The subscription fee and tax are separate. A hold reduces the available balance while a charge is pending.</p>
					<p className="mt-2">If totals differ, wait a few minutes and compare again. Use Manage billing to check invoices, update a payment method or cancel. In test mode, use test cards only.</p>
				</section>
				<section className="border-t border-line/30 pt-6">
					<h2 className="mb-2 text-xl font-bold">Contact Vecklab</h2>
					<p>Tell us what you expected and what happened. Please leave out sequences, files, payment details, passwords and private links.</p>
					<div className="my-4 flex flex-wrap gap-3">
						<a className={primaryButton} href="mailto:malcolm@malcolmjh.com?subject=Protein%20Fold%20Predictor%20bug&amp;body=Steps%20to%20repeat%0A%0AExpected%20result%0A%0AActual%20result%0A%0ABrowser%20and%20device%0A">Report a bug</a>
						<a className={button} href="mailto:malcolm@malcolmjh.com?subject=Protein%20Fold%20Predictor%20feedback">Send feedback</a>
					</div>
					<p className="text-sm text-secondary-font-color">These links open your email app. You can also write to malcolm@malcolmjh.com.</p>
				</section>
			</article>
		</PageShell>
	);
}
