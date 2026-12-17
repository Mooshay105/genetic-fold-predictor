import { SITE_NAME } from "./site-url";

type Evaluate = (key: string, fallback: boolean) => Promise<{ value?: unknown; reason: string }>;

/**
 * Checks Vercel's environment-specific flag before loading the application.
 * @param env Server deployment variables, never request headers.
 * @param evaluate The server-side Vercel Flags evaluator.
 * @returns Whether to serve only the maintenance response.
 */
export async function maintenanceEnabled(env: Record<string, string | undefined>, evaluate: Evaluate): Promise<boolean> {
	if (!env.VERCEL && !env.VERCEL_ENV && env.NODE_ENV !== "production") return false;
	const fallback = env.VERCEL_ENV !== "preview" && env.VERCEL_ENV !== "development";
	try {
		const result = await evaluate("maintenance-mode", fallback);
		if (result.reason === "error" || typeof result.value !== "boolean") return fallback;
		return result.value;
	} catch {
		return fallback;
	}
}

const PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#121212">
<title>Under maintenance · ${SITE_NAME}</title>
<link rel="icon" href="/icon.svg" type="image/svg+xml">
<style>
*{box-sizing:border-box}
body{margin:0;background:#121212;color:#fffbeb;font:1rem/1.55 system-ui,sans-serif}
main{max-width:43rem;margin:auto;padding:clamp(1.5rem,6vw,4rem);min-height:100vh;min-height:100svh;display:flex;flex-direction:column;justify-content:center;align-items:flex-start}
header{display:flex;gap:.8rem;align-items:center;font-weight:650;font-size:1.1rem}
img{width:3rem;height:3rem}
h1{margin:2.5rem 0 1.25rem;font-size:clamp(2rem,8vw,4.4rem);line-height:1.04;letter-spacing:-.045em}
p{color:#c6c6c6;font-size:clamp(1rem,3vw,1.2rem);max-width:33rem;margin:0}
a{display:inline-block;margin-top:2rem;padding:.8rem 1.4rem;border-radius:.6rem;background:#fffbeb;color:#121212;font-weight:650;text-decoration:none}
a:hover{background:#eae5d6}
a:focus-visible{outline:3px solid #00c8ff;outline-offset:5px}
</style>
</head>
<body>
<main>
<header><img src="/icon.svg" alt="" width="48" height="48">${SITE_NAME}</header>
<h1>Under maintenance</h1>
<p>We're updating Protein Fold Predictor. The workbench and account services are temporarily unavailable. Please check back later.</p>
<a href="/">Check again</a>
</main>
</body>
</html>`;

/**
 * Returns a self-contained, uncached outage page or a machine-readable error.
 * @param pathname Requested route without query parameters.
 * @param method HTTP request method.
 * @returns A temporary 503 response that does not require Clerk or JavaScript.
 */
export function maintenanceResponse(pathname: string, method: string): Response {
	const headers = {
		"Cache-Control": "private, no-store",
		"Retry-After": "3600",
		"Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'",
		"Referrer-Policy": "no-referrer",
		"X-Content-Type-Options": "nosniff",
	};
	if (method === "HEAD") return new Response(null, { status: 503, headers });
	if (method !== "GET" || pathname === "/api" || pathname.startsWith("/api/")) {
		return Response.json({ error: "Protein Fold Predictor is under maintenance." }, { status: 503, headers });
	}
	return new Response(PAGE, { status: 503, headers: { ...headers, "Content-Type": "text/html; charset=utf-8" } });
}
