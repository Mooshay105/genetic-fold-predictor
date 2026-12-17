import { afterEach, expect, test } from "bun:test";
import { GET } from "../app/api/pricing-rates/route";
import { displayCurrency, displayPrice, parseDailyRates, PRO_MONTHLY_USD } from "./pricing-currency";

const originalFetch = globalThis.fetch;
const now = Date.parse("2026-12-17T06:00:00Z");
const daily = `<Cube time='2026-12-16'>
	<Cube currency='USD' rate='1.25'/>
	<Cube currency='NZD' rate='2.00'/>
	<Cube currency='AUD' rate='1.75'/>
	<Cube currency='SEK' rate='11.50'/>
	<Cube currency='JPY' rate='173.36'/>
</Cube>`;
const rates = parseDailyRates(daily, now)!;

afterEach(() => {
	globalThis.fetch = originalFetch;
});

test("uses a single ECB date and divides euro rates by the USD rate", () => {
	expect(rates.date).toBe("2026-12-16");
	expect(rates.perUsd).toMatchObject({ USD: 1, EUR: 0.8, NZD: 1.6, AUD: 1.4, SEK: 9.2 });
	expect(parseDailyRates(daily.replaceAll("'", '"'), now)).toEqual(rates);
	expect(parseDailyRates(daily, now + 3 * 86400000)).toEqual(rates);
});

test("a Swedish browser in New Zealand gets NZD and an unknown country gets USD", () => {
	expect(displayCurrency("NZ", "sv-SE", rates)).toBe("NZD");
	expect(displayCurrency("au", "en-US", rates)).toBe("AUD");
	expect(displayCurrency("SE", "en-US", rates)).toBe("SEK");
	expect(displayCurrency("DE", "en-US", rates)).toBe("EUR");
	expect(displayCurrency("ZZ", "en-NZ", rates)).toBe("USD");
	expect(displayCurrency("CA", "en-NZ", rates)).toBe("USD");
	expect(displayCurrency("US", "en-NZ", rates)).toBe("USD");
});

test("browser region is used only when hosting supplies no country", () => {
	expect(displayCurrency(null, "en-NZ", rates)).toBe("NZD");
	expect(displayCurrency(null, "sv-SE", rates)).toBe("SEK");
	expect(displayCurrency(null, "en", rates)).toBe("USD");
	expect(displayCurrency(null, "bad_locale", rates)).toBe("USD");
});

test("display prices retain their ISO codes, currency rounding and local separators", () => {
	expect(PRO_MONTHLY_USD).toBe(10);
	expect(displayPrice(10, "NZD", rates, "en-NZ")).toMatch(/NZD\s*16\.00/);
	expect(displayPrice(10, "NZD", rates, "sv-SE")).toMatch(/16,00\s*NZD/);
	expect(displayPrice(10, "JPY", rates, "en-US")).toMatch(/JPY\s*1,387$/);
	expect(displayPrice(10, "GBP", rates, "en-US")).toMatch(/USD\s*10\.00/);
	expect(displayPrice(10, "SEK", null, "en-US")).toMatch(/USD\s*10\.00/);
});

test("expired, future, duplicate, truncated or invalid rate tables cannot determine prices", () => {
	for (const invalid of [
		"", daily.replace("12-16", "12-01"), daily.replace("12-16", "12-18"),
		daily.replace("12-16", "11-31"), daily.replace("USD", "GBP"),
		daily.replace("SEK", "USD"), daily.replace("1.25", "0"), daily.replace("1.25", "NaN"),
		daily.replace("</Cube>", ""),
	]) expect(parseDailyRates(invalid, now)).toBeNull();
});

test("only the public feed is fetched and visitor headers never go to the ECB", async () => {
	const calls: unknown[][] = [];
	globalThis.fetch = (async (...args: Parameters<typeof fetch>) => {
		calls.push(args);
		return new Response(daily.replace("2026-12-16", new Date().toISOString().slice(0, 10)));
	}) as typeof fetch;
	const response = await GET(new Request("https://example.org/api/pricing-rates", {
		headers: { "x-vercel-ip-country": "NZ", cookie: "private=fixture" },
	}));
	expect(response.status).toBe(200);
	expect(response.headers.get("cache-control")).toContain("no-store");
	expect(await response.json()).toMatchObject({ country: "NZ", rates: { perUsd: { NZD: 1.6 } } });
	expect(calls).toHaveLength(1);
	expect(calls[0][0]).toBe("https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml");
	expect(calls[0][1]).not.toHaveProperty("headers");
});

test("outages and malformed feeds offer no estimate and expose no diagnostics", async () => {
	for (const load of [
		async () => new Response("offline", { status: 503 }),
		async () => new Response("<html>unavailable</html>"),
		async () => { throw new Error("private timeout diagnostic"); },
	]) {
		globalThis.fetch = load as typeof fetch;
		const response = await GET(new Request("https://example.org/api/pricing-rates"));
		expect(response.status).toBe(503);
		expect(await response.json()).toEqual({ rates: null });
	}
});
