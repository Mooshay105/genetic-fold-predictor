"use client";

import { useDisplayCurrency } from "@/app/components/display-currency";
import { displayPrice, PRO_MONTHLY_USD } from "@/utils/pricing-currency";

const usd = displayPrice(PRO_MONTHLY_USD, "USD", null, "en-US");

export function ProPrice() {
	const { estimate, controls } = useDisplayCurrency();
	const local = estimate(PRO_MONTHLY_USD);
	return (
		<div className="flex flex-col gap-2">
			<div aria-live="polite" aria-atomic="true">
				<p className="text-2xl font-bold tabular-nums">
					{local ? <>About {local}</> : usd}
				</p>
				<p>per organization per month, plus usage</p>
				<p className="mt-2 text-sm text-secondary-font-color">
					{local ? <>Billed at {usd} per month plus usage in USD. Your bank’s rate may differ.</> : "All charges are in USD."}
				</p>
			</div>
			{controls}
		</div>
	);
}
