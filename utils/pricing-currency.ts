export const PRO_MONTHLY_USD = 10;

export type PricingRates = {
	date: string;
	perUsd: Record<string, number>;
};

const regionsByCurrency: Record<string, string> = {
	AUD: "AU CX CC KI NR NF TV", BRL: "BR", CAD: "CA", CHF: "CH LI", CNY: "CN", CZK: "CZ",
	DKK: "DK GL FO", EUR: "AD AT AX BE BG CY DE EE ES FI FR GF GP GR HR IE IT LT LU LV MC ME MF MQ MT NL PM PT RE SI SK SM VA XK YT BL",
	GBP: "GB GG IM JE", HKD: "HK", HUF: "HU", IDR: "ID", ILS: "IL", INR: "IN", ISK: "IS",
	JPY: "JP", KRW: "KR", MXN: "MX", MYR: "MY", NOK: "NO SJ", NZD: "NZ CK NU PN TK",
	PHP: "PH", PLN: "PL", RON: "RO", SEK: "SE", SGD: "SG", THB: "TH", TRY: "TR", ZAR: "ZA",
};

const regionCurrencies = new Map(Object.entries(regionsByCurrency).flatMap(([currency, regions]) =>
	regions.split(" ").map((region) => [region, currency] as const),
));

/**
 * Chooses a display currency without using a language alone to infer location.
 * @param country Country supplied by the hosting platform, if available.
 * @param locale Browser locale for requests without a country.
 * @param rates Available rates per US dollar.
 * @returns A supported ISO currency code or USD.
 */
export function displayCurrency(country: string | null, locale: string, rates: PricingRates): string {
	let region = country?.toUpperCase();
	if (!region) {
		try {
			region = new Intl.Locale(locale).region;
		} catch {
			return "USD";
		}
	}
	const currency = regionCurrencies.get(region ?? "");
	return currency && rates.perUsd[currency] > 0 ? currency : "USD";
}

/**
 * Reads one dated ECB daily euro reference table for display estimates.
 * @param xml Official daily exchange rate feed.
 * @param now Current timestamp in milliseconds.
 * @returns Rates per US dollar, or null for invalid or stale data.
 */
export function parseDailyRates(xml: string, now = Date.now()): PricingRates | null {
	const table = xml.match(/<Cube\s+time=['"](\d{4}-\d{2}-\d{2})['"]\s*>([\s\S]*?)<\/Cube>/);
	if (!table) return null;
	const [, date, rows] = table;
	const timestamp = Date.parse(date);
	if (!Number.isFinite(timestamp) || new Date(timestamp).toISOString().slice(0, 10) !== date ||
		timestamp > now || now - timestamp > 7 * 86_400_000) return null;

	const perEuro: Record<string, number> = { EUR: 1 };
	for (const match of rows.matchAll(/<Cube\s+currency=['"]([A-Z]{3})['"]\s+rate=['"](\d+(?:\.\d+)?)['"]\s*\/>/g)) {
		const [, code, raw] = match;
		if (code !== "USD" && !Object.hasOwn(regionsByCurrency, code)) continue;
		const value = Number(raw);
		if (!Number.isFinite(value) || value <= 0 || Object.hasOwn(perEuro, code)) return null;
		perEuro[code] = value;
	}
	if (!perEuro.USD) return null;
	const perUsd: Record<string, number> = {};
	for (const [code, rate] of Object.entries(perEuro)) {
		const ratio = rate / perEuro.USD;
		if (!Number.isFinite(ratio) || ratio <= 0) return null;
		perUsd[code] = ratio;
	}
	return { date, perUsd };
}

/**
 * Formats a USD price for display with an explicit currency code.
 * @param usd Original USD amount.
 * @param currency Selected ISO currency code.
 * @param rates Dated rates or null when no estimate is available.
 * @param locale Locale controlling separators and code placement.
 * @returns A localized amount with its code, falling back to the USD price.
 */
export function displayPrice(usd: number, currency: string, rates: PricingRates | null, locale: string): string {
	const rate = rates?.perUsd[currency];
	const code = rate && rate > 0 && Number.isFinite(rate) ? currency : "USD";
	return new Intl.NumberFormat(locale, { style: "currency", currency: code, currencyDisplay: "code" })
		.format(code === "USD" ? usd : usd * (rate ?? 1));
}
