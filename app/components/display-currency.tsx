"use client";

import { useEffect, useState } from "react";
import { displayCurrency, displayPrice, type PricingRates } from "@/utils/pricing-currency";

const currencyNames = new Intl.DisplayNames("en", { type: "currency" });

export function useDisplayCurrency() {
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
	const estimate = (usd: number) => local ? displayPrice(usd, currency, rates, navigator.language) : null;
	const controls = (
		<>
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
		</>
	);
	return { estimate, controls };
}
