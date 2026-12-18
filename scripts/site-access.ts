import { APP_PATH, PUBLIC_PAGES } from "../utils/site-url";

const domain = "protein-fold-predictor.malcolmjh.com";
const routes = [...PUBLIC_PAGES.map(page => page.path), APP_PATH, "/api/version"];

type Probe = (url: string, init: RequestInit) => Promise<Response>;

export async function checkSite(probe: Probe, mode: "maintenance" | "public" = "maintenance") {
	const checks = await Promise.all(["production", "beta"].flatMap(site => routes.map(async path => {
		const beta = site === "beta";
		const url = "https://" + (beta ? "beta." : "") + domain + path;
		try {
			const response = await probe(url, {
				method: "HEAD", redirect: "manual", signal: AbortSignal.timeout(10000), cache: "no-store",
			});
			if (beta && response.status === 302) {
				const target = new URL(response.headers.get("location") ?? "");
				if (target.origin === "https://vercel.com" && target.pathname === "/sso-api") return null;
			}
			if (!beta && mode === "public" && response.status === (path === "/api/version" ? 401 : 200)) return null;
			if (!beta && mode === "maintenance" && response.status === 503 && response.headers.get("retry-after") === "3600" &&
				response.headers.get("cache-control")?.includes("no-store")) return null;
			return `${site} ${path} returned an unexpected response (HTTP ${response.status})`;
		} catch {
			return `${site} ${path} could not be verified`;
		}
	})));
	return checks.filter(result => result !== null);
}
