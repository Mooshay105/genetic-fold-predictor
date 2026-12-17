import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NO_INDEX } from "@/utils/site-url";
import { sandboxEnabled } from "@/utils/stripe-sandbox";
import { sandboxStatus } from "@/utils/sandbox-actions";
import { workAccess } from "@/utils/work-access";
import { SandboxButton } from "./sandbox-button";

export const metadata: Metadata = { title: "Billing sandbox", robots: NO_INDEX };

export default async function BillingPage() {
	if (!sandboxEnabled()) notFound();
	const access = await workAccess();
	if (!access.ok || !access.isAdmin || !access.orgId) notFound();
	const status = await sandboxStatus(access.orgId);
	return (
		<main className="mx-auto flex max-w-xl flex-col gap-5 px-5 py-10">
			<Link href="/app" className="self-start underline">Back to the workbench</Link>
			<div>
				<p className="font-bold text-amber-300">Stripe sandbox · Test payments only</p>
				<h1 className="mt-2 text-3xl font-bold">Protein Fold Predictor Pro</h1>
				<p className="mt-2 text-secondary-font-color">Use a Stripe test card. No real money changes hands and hosted predictions stay disabled.</p>
			</div>
			{status.ok ? (
				<section className="flex flex-col gap-4 rounded-xl border border-line/40 p-5">
					<h2 className="break-words text-xl font-bold">{status.name}</h2>
					<dl className="flex flex-col gap-2">
						<div className="flex flex-wrap justify-between gap-2"><dt>Monthly fee per organization</dt><dd>USD 10.00</dd></div>
						<div className="flex flex-wrap justify-between gap-2"><dt>Hosted usage</dt><dd>Cost plus 50%</dd></div>
					</dl>
					<p className="border-t border-line/30 pt-4 font-bold">{status.active ? "Test subscription active" : "No active test subscription"}</p>
					<p className="text-secondary-font-color">
						{status.active
							? "Simulate USD 1.00 of costs plus USD 0.50 markup. Only one sample counts per subscription per UTC day."
							: "Checkout creates a separate test customer for this organization. Stripe bills the monthly fee upfront and usage at renewal."}
					</p>
					<SandboxButton key={access.orgId} orgId={access.orgId} active={status.active} />
				</section>
			) : <p role="alert">{status.message}</p>}
			<a href="/app/billing" className="self-start underline">Refresh billing status</a>
		</main>
	);
}
