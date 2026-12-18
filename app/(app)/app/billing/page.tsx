import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { NO_INDEX } from "@/utils/site-url";
import { billingConfig } from "@/utils/stripe-billing";
import { billingStatus } from "@/utils/billing-actions";
import { workAccess } from "@/utils/work-access";
import { Spending } from "./spending";
import { BillingButtons } from "./billing-buttons";

export const metadata: Metadata = { title: "Billing", robots: NO_INDEX };

const STATUS: Record<string, string> = {
	active: "Pro subscription active",
	trialing: "Pro trial active",
	past_due: "Payment failed. Update the card in Manage billing.",
	unpaid: "Unpaid. Update the card in Manage billing.",
	incomplete: "Waiting for the first payment",
	paused: "Subscription paused",
};

export default async function BillingPage() {
	const config = billingConfig();
	if (!config) notFound();
	const access = await workAccess();
	if (!access.ok || !access.isAdmin || !access.orgId) notFound();
	const status = await billingStatus(access.orgId);
	const test = config.mode === "test";
	return (
		<main className="mx-auto flex max-w-2xl flex-col gap-5 px-3 py-5 sm:px-5 sm:py-10">
			<Link href="/app" className="self-start underline">Back to the workbench</Link>
			<div>
				{test && <p className="font-bold text-amber-300">Stripe test mode · No real money</p>}
				<h1 className="mt-2 text-3xl font-bold">Protein Fold Predictor Pro</h1>
				<p className="mt-2 text-secondary-font-color">
					{test ? "Use a Stripe test card. Hosted predictions stay disabled." : "Hosted predictions are not available yet."}
				</p>
			</div>
			{status.ok ? (
				<section className="flex flex-col gap-4 rounded-xl border border-line/40 p-3 sm:p-5">
					<h2 className="break-words text-xl font-bold">{status.name}</h2>
					<dl className="flex flex-col gap-2">
						<div className="flex flex-wrap justify-between gap-2"><dt>Monthly fee per organization</dt><dd>USD 10.00</dd></div>
						<div className="flex flex-wrap justify-between gap-2"><dt>Hosted usage</dt><dd>Cost plus 50%</dd></div>
					</dl>
					<p className="border-t border-line/30 pt-4 font-bold">
						{status.status ? STATUS[status.status] ?? "Subscription status: " + status.status : "No subscription"}
					</p>
					{status.cancelAt && (
						<p className="text-amber-200">Cancellation scheduled for {new Date(status.cancelAt * 1000).toISOString().slice(0, 10)} (UTC). Check Manage billing for details.</p>
					)}
					{!status.status && (
						<p className="text-secondary-font-color">Stripe bills the monthly fee upfront and usage at renewal.</p>
					)}
					<BillingButtons
						key={access.orgId} orgId={access.orgId} test={test}
						subscribed={status.status !== null} canSample={status.active && !!status.budget} customer={status.customer}
					/>
					<Spending key={access.orgId + "-spending"} orgId={access.orgId} budget={status.budget} test={test} />
				</section>
			) : <p role="alert">{status.message}</p>}
			<div className="flex flex-wrap justify-between gap-3">
				<a href="/app/billing" className="underline">Refresh billing status</a>
				<Link href="/support#billing" className="underline">Billing help</Link>
			</div>
		</main>
	);
}
