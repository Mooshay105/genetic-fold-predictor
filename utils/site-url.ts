/** The product name shown in titles and link previews. */
export const SITE_NAME = "Protein Fold Predictor";

/** The site's description for search results and link previews. */
export const SITE_DESCRIPTION = "Predict and view the 3D structure of proteins, DNA and RNA with Boltz-2 and more models.";

/** Base URL used when no environment variable names one, such as in local development. */
export const LOCAL_SITE_URL = "http://localhost:3000";

/** Public pages listed in the sitemap, as paths from the site root. */
export const SITEMAP_PATHS = ["/", "/workbench", "/docs", "/credits", "/privacy"] as const;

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
 * Builds a page's title, canonical link and link-preview metadata.
 * @param path The page's path from the site root, such as `/docs`.
 * @param title The page's name, or undefined for the home page.
 * @returns Metadata fields for the page; URLs are relative to `metadataBase`.
 */
export function pageMetadata(path: string, title?: string) {
	const fullTitle = title ? `${title} - ${SITE_NAME}` : SITE_NAME;
	return {
		title: fullTitle,
		alternates: { canonical: path },
		openGraph: { title: fullTitle, description: SITE_DESCRIPTION, url: path, siteName: SITE_NAME, type: "website" as const },
	};
}
