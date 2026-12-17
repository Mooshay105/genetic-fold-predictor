"use client";

import { useEffect, useState } from "react";
import { displayCurrency, displayPrice, PRO_MONTHLY_USD, type PricingRates } from "@/utils/pricing-currency";

const usd = displayPrice(PRO_MONTHLY_USD, "USD", null, "en-US");
const currencyNames = new Intl.DisplayNames("en", { type: "currency" });

export function ProPrice() {
	const [rates, setRates] = useState<PricingRates | null>();
	const [currency, setCurrency] = useState("USD");

	useEffect(() => {
		const controller = new AbortController();
		async function loadRates() {
			try {
				const response = await fetch("/api/pricing-rates", { signal: controller.signal });
				if (!response.ok) throw new Error("Rates unavailable");
				const data: { country: string | null; rates: PricingRates } = await response.json();
				if (controller.signal.aborted) return;
				setCurrency(displayCurrency(data.country, navigator.language, data.rates));
				setRates(data.rates);
			} catch {
				if (!controller.signal.aborted) setRates(null);
			}
		}
		void loadRates();
		return () => controller.abort();
	}, []);

	const local = rates && currency !== "USD";
	return (
		<div className="flex flex-col gap-2">
			<div aria-live="polite" aria-atomic="true">
				<p className="text-2xl font-bold tabular-nums">
					{local ? <>About {displayPrice(PRO_MONTHLY_USD, currency, rates, navigator.language)}</> : usd}
				</p>
				<p>per organization per month, plus usage</p>
				<p className="mt-2 text-sm text-secondary-font-color">
					{local ? <>Billed at {usd} per month plus usage in USD. Your bank’s rate may differ.</> : "All charges are in USD."}
				</p>
			</div>
			{rates && (
				<label className="flex flex-wrap items-center gap-2 text-sm">
					Display currency
					<select className="max-w-full rounded-lg border border-line/40 bg-raised px-3 py-2" value={currency} onChange={(event) => setCurrency(event.target.value)}>
						{Object.keys(rates.perUsd).sort().map((code) => (
							<option key={code} value={code}>{code} — {currencyNames.of(code)}</option>
						))}
					</select>
				</label>
			)}
			{local && (
				<p className="text-sm text-secondary-font-color">
					Estimate based on <a className="underline" href="https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html">ECB rates</a>{" "}
					from <time dateTime={rates.date}>{rates.date}</time>.
				</p>
			)}
			{rates === null && <p className="text-sm text-secondary-font-color">Local estimates are temporarily unavailable.</p>}
		</div>
	);
}
