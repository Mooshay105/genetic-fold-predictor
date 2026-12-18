"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { button, primaryButton } from "@/app/components/ui";
import { openBillingPortal, sendUsageSample, startCheckout } from "@/utils/billing-actions";

type Props = { orgId: string; test: boolean; subscribed: boolean; canSample: boolean; customer: boolean };

export function BillingButtons({ orgId, test, subscribed, canSample, customer }: Props) {
	const router = useRouter();
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [sent, setSent] = useState(false);

	async function run(action: () => Promise<{ ok: true; url: string } | { ok: true; message: string } | { ok: false; message: string }>) {
		setBusy(true);
		setMessage("");
		try {
			const result = await action();
			if (result.ok && "url" in result) window.location.assign(result.url);
			else {
				setMessage(result.message);
				setSent(result.ok);
				router.refresh();
			}
		} catch {
			setMessage("Check your connection and refresh the billing status.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<>
			<div className="flex flex-wrap gap-3">
				{!subscribed && (
					<button type="button" className={primaryButton} disabled={busy} onClick={() => run(() => startCheckout(orgId))}>
						{busy ? "Checking…" : test ? "Open test checkout" : "Subscribe to Pro"}
					</button>
				)}
				{customer && (
					<button type="button" className={subscribed ? primaryButton : button} disabled={busy} onClick={() => run(() => openBillingPortal(orgId))}>
						Manage billing
					</button>
				)}
				{test && canSample && (
					<button type="button" className={button} disabled={busy || sent} onClick={() => run(() => sendUsageSample(orgId))}>
						Simulate USD 1.50 usage
					</button>
				)}
			</div>
			{message && <p role="status">{message}</p>}
		</>
	);
}
