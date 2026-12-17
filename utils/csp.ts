/**
 * Inline script the root layout runs before the first paint: it copies the `font` cookie onto
 * `<html data-font>`, so static pages show the chosen typeface without a flash. Keep the names
 * in step with `FONTS` and `FONT_COOKIE` in `utils/preferences.ts`.
 */
export const FONT_SCRIPT =
	'try{var m=document.cookie.match(/(?:^|;\\s*)font=(comic|legible|roboto|system)(?:;|$)/);if(m)document.documentElement.dataset.font=m[1]}catch(e){}';

/** CSP source for `FONT_SCRIPT`: its SHA-256 digest in base64. The tests check it against the script. */
export const FONT_SCRIPT_HASH = "'sha256-Zc2OaP+gJSjGS+5H7u+n6UERtgZs807fwZ+sSo7f9XY='";

/** Where scripts on public pages may come from besides the site: the 3D viewer, Cloudflare's bot check and Clerk's bot protection. */
const STATIC_SCRIPT_HOSTS = ["https://cdn.jsdelivr.net", "https://challenges.cloudflare.com", "https://*.protect.clerk.com"];

/** Host PostHog may load optional analytics code from, allowed only when PostHog is configured. */
const POSTHOG_ASSETS = "https://us-assets.i.posthog.com";

/** Options for the public pages' policy. */
export type StaticPolicyOptions = {
	/** Adds what the Next.js dev server needs. */
	development?: boolean;
	/** Clerk publishable key, which names the Clerk Frontend API host its scripts load from. */
	clerkPublishableKey?: string;
	/** Whether PostHog is configured (`NEXT_PUBLIC_POSTHOG_KEY` is set). */
	posthog?: boolean;
};

/**
 * Lists the directives both policies share.
 * @param development Adds WebSocket sources for the Next.js dev server.
 * @returns Directives other than `script-src`.
 */
function sharedDirectives(development: boolean): string[] {
	return [
		"default-src 'none'",
		"script-src-attr 'none'",
		"style-src 'self' 'unsafe-inline'",
		"font-src 'self'",
		"img-src 'self' data: blob: https://img.clerk.com",
		"connect-src 'self' https: http://localhost:* http://127.0.0.1:*" + (development ? " ws://localhost:* ws://127.0.0.1:*" : ""),
		"worker-src 'self' blob:",
		"frame-src 'self' https://challenges.cloudflare.com https://*.protect.clerk.com https://*.clerk.accounts.dev",
		"object-src 'none'",
		"base-uri 'none'",
		"frame-ancestors 'none'",
		"form-action 'self'",
	];
}

/**
 * Reads the Clerk Frontend API host from a publishable key (`pk_test_` or `pk_live_` and the base64 of the host and `$`).
 * @param publishableKey The publishable key, or undefined.
 * @returns `https://` plus the host, or null when the key is missing or malformed.
 */
export function clerkFrontendApi(publishableKey: string | undefined): string | null {
	const match = /^pk_(?:test|live)_([A-Za-z0-9+/=_-]+)$/.exec(publishableKey?.trim() ?? "");
	if (!match) return null;
	let decoded: string;
	try {
		decoded = atob(match[1].replace(/-/g, "+").replace(/_/g, "/"));
	} catch {
		return null;
	}
	const host = decoded.replace(/\$$/, "");
	return /^[a-z0-9-]+(?:\.[a-z0-9-]+)+$/i.test(host) ? `https://${host.toLowerCase()}` : null;
}

/**
 * Builds the policy for the signed-in app, which renders per request: only scripts carrying the
 * request's nonce run, plus whatever they load (`'strict-dynamic'`) and `FONT_SCRIPT`.
 * @param nonce Per-request nonce for Next.js, Clerk and their scripts; without one no script may run.
 * @param development Adds `'unsafe-eval'` and WebSocket sources that the Next.js dev server needs.
 * @returns The policy, with directives separated by `; `.
 */
export function contentSecurityPolicy(nonce?: string, development = process.env.NODE_ENV === "development") {
	const scripts = nonce ? `'nonce-${nonce}' 'strict-dynamic' ${FONT_SCRIPT_HASH}${development ? " 'unsafe-eval'" : ""}` : "'none'";
	const [first, ...rest] = sharedDirectives(development);
	return [first, `script-src ${scripts}`, ...rest].join("; ");
}

/**
 * Builds the policy for public pages, which are rendered once at build time and so cannot carry a
 * nonce. Scripts may come from the site, inline (Next.js's page data and `FONT_SCRIPT`), Clerk's
 * Frontend API and the fixed hosts the pages use. These pages show no user content.
 * @param options Development mode, the Clerk publishable key, and whether PostHog is configured.
 * @returns The policy, with directives separated by `; `.
 */
export function staticContentSecurityPolicy(options: StaticPolicyOptions = {}) {
	const development = options.development ?? process.env.NODE_ENV === "development";
	const clerk = clerkFrontendApi(options.clerkPublishableKey);
	const sources = [
		"'self'",
		"'unsafe-inline'",
		...(clerk ? [clerk] : []),
		...STATIC_SCRIPT_HOSTS,
		...(options.posthog ? [POSTHOG_ASSETS] : []),
		...(development ? ["'unsafe-eval'"] : []),
	];
	const [first, ...rest] = sharedDirectives(development);
	return [first, `script-src ${sources.join(" ")}`, ...rest].join("; ");
}
