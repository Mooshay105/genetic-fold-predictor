/** The product name shown in titles and link previews. */
export const SITE_NAME = "Protein Fold Predictor";

/** The site's description for search results and link previews. */
export const SITE_DESCRIPTION = "Predict and view the 3D structure of proteins, DNA and RNA with Boltz-2 and more models.";

/** Base URL used when no environment variable names one, such as in local development. */
export const LOCAL_SITE_URL = "http://localhost:3000";

/** Path of the signed-in workbench. It is rendered per request and never indexed. */
export const APP_PATH = "/app";

/** A public page: rendered once at build time and served with the static Content-Security-Policy. */
export type PublicPage = {
	/** A review copy excluded from search and sitemap discovery. */
	draft?: boolean;
	/** Path from the site root. */
	path: string;
	/** Page name shown before the site name in the title; none for the home page. */
	title?: string;
	/** One or two sentences for search results and link previews. */
	description: string;
};

/** Every public page, in sitemap order. */
export const PUBLIC_PAGES: readonly PublicPage[] = [
	{ path: "/", description: SITE_DESCRIPTION },
	{ path: "/docs", title: "Docs", description: "How Protein Fold Predictor works, and how to install, run, update and share your own fold-server." },
	{ path: "/security", draft: true, title: "Security", description: "How Protein Fold Predictor and fold-server protect sequences, results and access tokens." },
	{ path: "/support", title: "Support", description: "Get help with the workbench and server access, report a bug or share feedback." },
	{ path: "/credits", title: "Credits", description: "The open-source models, libraries and services Protein Fold Predictor is built on." },
	{ path: "/licences", draft: true, title: "Licences", description: "The licence of Protein Fold Predictor and fold-server, and where to find each model's licence." },
	{ path: "/privacy", draft: true, title: "Privacy", description: "What the website and connected servers receive, your privacy choices and how to request access or correction." },
	{ path: "/operator-agreement", draft: true, title: "Operator agreement", description: "Proposed responsibilities for a university, company or other organisation running a shared server." },
	{ path: "/terms", draft: true, title: "Terms", description: "Draft terms of use for Protein Fold Predictor." },
	{ path: "/acceptable-use", draft: true, title: "Acceptable use", description: "Draft acceptable use policy for Protein Fold Predictor and fold-server." },
];

/** Public page paths listed in the sitemap. */
export const SITEMAP_PATHS = PUBLIC_PAGES.filter((page) => !page.draft).map((page) => page.path);

/** Robots setting for pages search engines should neither index nor follow, such as the workbench. */
export const NO_INDEX = { index: false, follow: false } as const;

/**
 * Tells whether a request path is one of the public pages, ignoring one trailing slash.
 * @param pathname The request path, without query or hash.
 * @returns True for a public page.
 */
export function isPublicPage(pathname: string): boolean {
	const path = pathname.length > 1 ? pathname.replace(/\/$/, "") : pathname;
	return PUBLIC_PAGES.some((page) => page.path === path);
}

/**
 * Builds a public page's metadata from `PUBLIC_PAGES`.
 * @param path A path listed in `PUBLIC_PAGES`.
 * @returns The page's title, description, canonical link and link-preview metadata.
 */
export function publicPageMetadata(path: string) {
	const page = PUBLIC_PAGES.find((item) => item.path === path);
	if (!page) throw new Error(`${path} is not a public page.`);
	const title = page.draft ? `Draft — ${page.title}` : page.title;
	const metadata = pageMetadata(page.path, title, page.description);
	return page.draft ? { ...metadata, robots: NO_INDEX } : metadata;
}

/** The environment variables the site URL helpers read. */
export type SiteEnv = {
	/** The site's public base URL, such as `https://example.com`. */
	NEXT_PUBLIC_SITE_URL?: string;
	/** Set by Vercel: the project's production hostname, without a scheme. */
	VERCEL_PROJECT_PRODUCTION_URL?: string;
	/** Comma-separated hostnames that should redirect to `NEXT_PUBLIC_SITE_URL`. */
	SITE_REDIRECT_FROM_HOSTS?: string;
	/** Other variables, so `process.env` fits this type. */
	[name: string]: string | undefined;
};

/** A host redirect in the shape `next.config.ts` `redirects()` expects. */
export type HostRedirect = {
	/** Path pattern to match. */
	source: string;
	/** Only redirect when the request's host matches. */
	has: { type: "host"; value: string }[];
	/** Where to send the request, keeping the path. */
	destination: string;
	/** 301 for pages, 308 for the API so POST requests keep their method and body. */
	statusCode: 301 | 308;
};

/**
 * Parses an http or https URL and keeps only its origin.
 * @param value The URL text.
 * @returns The origin as a URL, or null when the value is not an http(s) URL.
 */
function parseOrigin(value: string | undefined): URL | null {
	const text = value?.trim();
	if (!text) return null;
	try {
		const url = new URL(text);
		return url.protocol === "https:" || url.protocol === "http:" ? new URL(url.origin) : null;
	} catch {
		return null;
	}
}

/**
 * Works out the site's public base URL: `NEXT_PUBLIC_SITE_URL` when it is a
 * valid http(s) URL, otherwise Vercel's production hostname, otherwise
 * `http://localhost:3000`.
 * @param env The environment, `process.env` by default.
 * @returns The base URL, with no path.
 */
export function siteUrl(env: SiteEnv = process.env): URL {
	const host = env.VERCEL_PROJECT_PRODUCTION_URL?.trim();
	return parseOrigin(env.NEXT_PUBLIC_SITE_URL) ?? parseOrigin(host ? `https://${host}` : undefined) ?? new URL(LOCAL_SITE_URL);
}

/**
 * Reads the hostnames that should redirect to the site, from
 * `SITE_REDIRECT_FROM_HOSTS`. Redirects stay off unless `NEXT_PUBLIC_SITE_URL`
 * is set, and the site's own hostname is never listed, so a redirect can not
 * loop.
 * @param env The environment, `process.env` by default.
 * @returns Lowercase hostnames, without duplicates.
 */
export function redirectHosts(env: SiteEnv = process.env): string[] {
	const target = parseOrigin(env.NEXT_PUBLIC_SITE_URL);
	if (!target) return [];
	const hosts = (env.SITE_REDIRECT_FROM_HOSTS ?? "")
		.split(",")
		.map((host) => host.trim().toLowerCase())
		.filter((host) => /^[a-z0-9.-]+$/.test(host) && host !== target.hostname);
	return [...new Set(hosts)];
}

/**
 * Builds the redirects from each old hostname to the site, keeping the path
 * and query. Pages get a 301. `/api/*` gets a 308, because a 301 turns a POST
 * into a GET and would drop fold-server heartbeats sent to the old hostname.
 * @param env The environment, `process.env` by default.
 * @returns The redirects, empty when none are configured.
 */
export function hostRedirects(env: SiteEnv = process.env): HostRedirect[] {
	const origin = siteUrl(env).origin;
	return redirectHosts(env).flatMap((host): HostRedirect[] => {
		const has = [{ type: "host" as const, value: host.replace(/\./g, "\\.") }];
		return [
			{ source: "/api/:path*", has, destination: `${origin}/api/:path*`, statusCode: 308 },
			{ source: "/:path*", has, destination: `${origin}/:path*`, statusCode: 301 },
		];
	});
}

/**
 * Builds a page's title, description, canonical link and link-preview metadata.
 * @param path The page's path from the site root, such as `/docs`.
 * @param title The page's name, or undefined for the home page.
 * @param description The page's description, the site's description by default.
 * @returns Metadata fields for the page; URLs are relative to `metadataBase`.
 */
export function pageMetadata(path: string, title?: string, description: string = SITE_DESCRIPTION) {
	const fullTitle = title ? `${title} - ${SITE_NAME}` : SITE_NAME;
	return {
		title: fullTitle,
		description,
		alternates: { canonical: path },
		openGraph: { title: fullTitle, description, url: path, siteName: SITE_NAME, type: "website" as const },
	};
}

/**
 * Builds the robots.txt rules: crawl the public pages, skip the workbench and the API, and point at the sitemap.
 * @param env The environment, `process.env` by default.
 * @returns Rules in the shape `app/robots.ts` returns.
 */
export function robotsRules(env: SiteEnv = process.env) {
	if (env.VERCEL_ENV === "preview") return { rules: [{ userAgent: "*", disallow: "/" }] };
	const base = siteUrl(env);
	return {
		rules: [{ userAgent: "*", allow: "/", disallow: [APP_PATH, "/workbench", "/api/"] }],
		sitemap: new URL("/sitemap.xml", base).href,
		host: base.origin,
	};
}
