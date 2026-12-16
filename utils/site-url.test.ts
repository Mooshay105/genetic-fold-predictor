import { expect, test } from "bun:test";
import { SITEMAP_PATHS, hostRedirects, pageMetadata, redirectHosts, siteUrl } from "./site-url";

const NEW = "https://protein-fold-predictor.malcolmjh.com";
const OLD = "genetic-fold-predictor.malcolmjh.com";

test("reads the base URL from NEXT_PUBLIC_SITE_URL and keeps only its origin", () => {
	expect(siteUrl({ NEXT_PUBLIC_SITE_URL: `${NEW}/` }).href).toBe(`${NEW}/`);
	expect(siteUrl({ NEXT_PUBLIC_SITE_URL: ` ${NEW}/docs?x=1 ` }).href).toBe(`${NEW}/`);
	expect(siteUrl({ NEXT_PUBLIC_SITE_URL: NEW, VERCEL_PROJECT_PRODUCTION_URL: "other.example" }).origin).toBe(NEW);
});

test("falls back to Vercel's production hostname, then localhost", () => {
	expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: "app.example.com" }).origin).toBe("https://app.example.com");
	expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "not a url", VERCEL_PROJECT_PRODUCTION_URL: "app.example.com" }).origin).toBe("https://app.example.com");
	expect(siteUrl({ NEXT_PUBLIC_SITE_URL: "ftp://example.com" }).origin).toBe("http://localhost:3000");
	expect(siteUrl({ VERCEL_PROJECT_PRODUCTION_URL: " " }).origin).toBe("http://localhost:3000");
	expect(siteUrl({}).origin).toBe("http://localhost:3000");
	expect(siteUrl().protocol).toMatch(/^https?:$/);
});

test("lists redirect hosts only when the target URL is set, without the target itself", () => {
	expect(redirectHosts({ SITE_REDIRECT_FROM_HOSTS: OLD })).toEqual([]);
	expect(redirectHosts({ NEXT_PUBLIC_SITE_URL: NEW })).toEqual([]);
	expect(redirectHosts({ NEXT_PUBLIC_SITE_URL: NEW, SITE_REDIRECT_FROM_HOSTS: "" })).toEqual([]);
	expect(
		redirectHosts({
			NEXT_PUBLIC_SITE_URL: NEW,
			SITE_REDIRECT_FROM_HOSTS: ` ${OLD.toUpperCase()}, ,${OLD},protein-fold-predictor.malcolmjh.com,bad/host,www.example.com`,
		}),
	).toEqual([OLD, "www.example.com"]);
	expect(redirectHosts()).toBeArray();
});

test("redirects pages with 301 and the API with 308 from each old host", () => {
	expect(hostRedirects({ NEXT_PUBLIC_SITE_URL: NEW, SITE_REDIRECT_FROM_HOSTS: OLD })).toEqual([
		{ source: "/api/:path*", has: [{ type: "host", value: "genetic-fold-predictor\\.malcolmjh\\.com" }], destination: `${NEW}/api/:path*`, statusCode: 308 },
		{ source: "/:path*", has: [{ type: "host", value: "genetic-fold-predictor\\.malcolmjh\\.com" }], destination: `${NEW}/:path*`, statusCode: 301 },
	]);
	expect(hostRedirects({ SITE_REDIRECT_FROM_HOSTS: OLD })).toEqual([]);
	expect(hostRedirects()).toBeArray();
});

test("the escaped host pattern matches only the old hostname", () => {
	const [rule] = hostRedirects({ NEXT_PUBLIC_SITE_URL: NEW, SITE_REDIRECT_FROM_HOSTS: OLD });
	const matcher = new RegExp(`^${rule.has[0].value}$`);
	expect(matcher.test(OLD)).toBe(true);
	expect(matcher.test("genetic-fold-predictorXmalcolmjh.com")).toBe(false);
	expect(matcher.test("protein-fold-predictor.malcolmjh.com")).toBe(false);
});

test("builds titles, canonical paths and link previews", () => {
	expect(pageMetadata("/")).toEqual({
		title: "Protein Fold Predictor",
		alternates: { canonical: "/" },
		openGraph: {
			title: "Protein Fold Predictor",
			description: "Predict and view the 3D structure of proteins, DNA and RNA with Boltz-2 and more models.",
			url: "/",
			siteName: "Protein Fold Predictor",
			type: "website",
		},
	});
	expect(pageMetadata("/docs", "Docs")).toMatchObject({ title: "Docs - Protein Fold Predictor", alternates: { canonical: "/docs" }, openGraph: { url: "/docs" } });
	expect(SITEMAP_PATHS).toEqual(["/", "/workbench", "/docs", "/credits", "/privacy"]);
});
