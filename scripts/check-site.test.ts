import { PUBLIC_PAGES } from "../utils/site-url";
import { expect, test } from "bun:test";
import { checkSite } from "./site-access";

test("monitor accepts only the expected maintenance and protected beta responses", async () => {
	const routes = new Set<string>();
	const failures = await checkSite(async (url, options) => {
		routes.add(url);
		expect(options).toMatchObject({ method: "HEAD", redirect: "manual" });
		expect(options.headers).toBeUndefined();
		return url.startsWith("https://beta.") ?
			Response.redirect("https://vercel.com/sso-api?private", 302) :
			new Response(null, { status: 503, headers: { "Retry-After": "3600", "Cache-Control": "private, no-store" } });
	});
	expect(routes.size).toBe((PUBLIC_PAGES.length + 2) * 2);
	expect(failures).toEqual([]);
});

test("monitor catches outages, public access, arbitrary 503s and wrong redirects without leaking details", async () => {
	for (const result of [200, 503, 302, 0]) {
		const failures = await checkSite(async () => {
			if (!result) throw new Error("private");
			if (result === 302) return Response.redirect("https://vercel.com.invalid/sso-api?private", 302);
			return new Response(null, { status: result });
		});
		expect(failures).toHaveLength((PUBLIC_PAGES.length + 2) * 2);
		expect(failures.join(" ")).not.toContain("private");
	}
});

test("public monitoring checks anonymous API denial and preserves the beta sign-in requirement", async () => {
	const live = async (url: string) => url.startsWith("https://beta.") ?
		Response.redirect("https://vercel.com/sso-api", 302) :
		new Response(null, { status: url.endsWith("/api/version") ? 401 : 200 });
	expect(await checkSite(live, "public")).toEqual([]);
	expect(await checkSite(live)).toHaveLength(PUBLIC_PAGES.length + 2);
	const failures = await checkSite(async url => url.endsWith("/api/version") || url.endsWith("/support") ?
		new Response(null, { status: url.endsWith("/support") ? 503 : 200 }) : live(url), "public");
	expect(failures).toHaveLength(4);
	expect(failures).toContain("production /api/version returned an unexpected response (HTTP 200)");
	expect(failures).toContain("production /support returned an unexpected response (HTTP 503)");
});
