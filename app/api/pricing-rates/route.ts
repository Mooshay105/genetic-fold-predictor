import { parseDailyRates } from "@/utils/pricing-currency";

const DAILY_RATES = "https://www.ecb.europa.eu/stats/eurofxref/eurofxref-daily.xml";

export async function GET(request: Request) {
	const region = request.headers.get("x-vercel-ip-country");
	const country = region && /^[a-z]{2}$/i.test(region) ? region.toUpperCase() : null;
	const headers = { "Cache-Control": "private, no-store" };
	try {
		const response = await fetch(DAILY_RATES, {
			next: { revalidate: 6 * 60 * 60 },
			signal: AbortSignal.timeout(4000),
			redirect: "error",
		});
		const rates = response.ok ? parseDailyRates(await response.text()) : null;
		if (rates) return Response.json({ country, rates }, { headers });
	} catch {}
	return Response.json({ rates: null }, { headers, status: 503 });
}
