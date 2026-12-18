import { expect, test } from "bun:test";
import { APP_PATH, NO_INDEX, PUBLIC_PAGES, SITEMAP_PATHS, hostRedirects, isPublicPage, pageMetadata, publicPageMetadata, redirectHosts, robotsRules, siteUrl } from "./site-url";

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
		description: "Predict and view the 3D structure of proteins, DNA and RNA with Boltz-2 and more models.",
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
	expect(pageMetadata("/x", "X", "About x.")).toMatchObject({ description: "About x.", openGraph: { description: "About x." } });
});

test("lists public pages for the sitemap and the static policy, never the workbench", () => {
	expect(SITEMAP_PATHS).toEqual(["/", "/docs", "/support", "/credits"]);
	expect(new Set(SITEMAP_PATHS).size).toBe(SITEMAP_PATHS.length);
	for (const page of PUBLIC_PAGES) expect(page.description.length).toBeGreaterThan(10);
	expect(isPublicPage("/")).toBe(true);
	expect(isPublicPage("/docs/")).toBe(true);
	expect(isPublicPage(APP_PATH)).toBe(false);
	expect(isPublicPage("/workbench")).toBe(false);
	expect(isPublicPage("/docs/x")).toBe(false);
	expect(isPublicPage("/api/version")).toBe(false);
	expect(NO_INDEX).toEqual({ index: false, follow: false });
});

test("publicPageMetadata uses each page's own description and rejects unknown paths", () => {
	expect(publicPageMetadata("/security")).toMatchObject({
		title: "Draft — Security - Protein Fold Predictor",
		description: PUBLIC_PAGES.find((page) => page.path === "/security")?.description,
		alternates: { canonical: "/security" },
	});
	expect(publicPageMetadata("/").title).toBe("Protein Fold Predictor");
	expect(() => publicPageMetadata("/nope")).toThrow("not a public page");
});

test("robots rules keep crawlers out of the workbench and the API and name the sitemap", () => {
	expect(robotsRules({ NEXT_PUBLIC_SITE_URL: NEW })).toEqual({
		rules: [{ userAgent: "*", allow: "/", disallow: ["/app", "/workbench", "/api/"] }],
		sitemap: `${NEW}/sitemap.xml`,
		host: NEW,
	});
});

test("review copies keep the static policy and opt out of search discovery", () => {
	for (const path of ["/operator-agreement", "/terms", "/acceptable-use", "/security", "/licences", "/privacy"]) {
		expect(isPublicPage(path)).toBe(true);
		expect(publicPageMetadata(path)).toMatchObject({ robots: NO_INDEX });
		expect(SITEMAP_PATHS).not.toContain(path);
	}
	expect(publicPageMetadata("/docs")).not.toHaveProperty("robots");
});

test("preview disallows all crawlers and omits sitemap discovery", () => {
	expect(robotsRules({ VERCEL_ENV: "preview" })).toEqual({ rules: [{ userAgent: "*", disallow: "/" }] });
});
