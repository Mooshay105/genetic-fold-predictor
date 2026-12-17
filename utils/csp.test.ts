import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { FONT_SCRIPT, FONT_SCRIPT_HASH, clerkFrontendApi, contentSecurityPolicy, staticContentSecurityPolicy } from "./csp";
import { FONTS, FONT_COOKIE } from "./preferences";

const scriptSrc = (policy: string) => policy.split("; ").find((rule) => rule.startsWith("script-src "));
const clerkKey = (host: string, prefix = "pk_test_") => prefix + btoa(`${host}$`);

test("app scripts require a nonce, with eval limited to development", () => {
	const policy = contentSecurityPolicy("example", false);
	expect(scriptSrc(policy)).toBe(`script-src 'nonce-example' 'strict-dynamic' ${FONT_SCRIPT_HASH}`);
	expect(policy).not.toContain("unsafe-eval");
	expect(policy).not.toContain("unsafe-inline' https");
	for (const rule of ["default-src", "script-src-attr", "object-src", "frame-ancestors", "base-uri"]) {
		expect(policy).toContain(rule + " 'none'");
	}
	expect(contentSecurityPolicy(undefined, false)).toContain("script-src 'none'");
	expect(contentSecurityPolicy("example", true)).toContain("'unsafe-eval'");
	expect(contentSecurityPolicy("example", true)).toContain("ws://localhost:*");
});

test("fonts load only from the site now that next/font self-hosts them", () => {
	for (const policy of [contentSecurityPolicy("n", false), staticContentSecurityPolicy({ development: false })]) {
		expect(policy).toContain("font-src 'self';");
		expect(policy).not.toContain("googleapis");
		expect(policy).not.toContain("gstatic");
	}
});

test("the font script hash matches the script and the script knows every font", () => {
	expect(FONT_SCRIPT_HASH).toBe(`'sha256-${createHash("sha256").update(FONT_SCRIPT).digest("base64")}'`);
	expect(FONT_SCRIPT).toContain(`${FONT_COOKIE}=(${Object.keys(FONTS).join("|")})`);
});

test("public pages allow inline scripts and named hosts, without a nonce or a hash", () => {
	const policy = staticContentSecurityPolicy({ development: false, clerkPublishableKey: clerkKey("clerk.example.com", "pk_live_") });
	const scripts = scriptSrc(policy)!;
	expect(scripts).toBe(
		"script-src 'self' 'unsafe-inline' https://clerk.example.com https://cdn.jsdelivr.net https://challenges.cloudflare.com https://*.protect.clerk.com",
	);
	expect(scripts).not.toContain("sha256-");
	expect(scripts).not.toContain("nonce-");
	expect(scripts).not.toContain("https: ");
	expect(policy).toContain("frame-ancestors 'none'");
	expect(scriptSrc(staticContentSecurityPolicy({ development: false, posthog: true }))).toContain("https://us-assets.i.posthog.com");
	expect(scriptSrc(staticContentSecurityPolicy({ development: false }))).not.toContain("posthog");
	expect(scriptSrc(staticContentSecurityPolicy({ development: true }))).toContain("'unsafe-eval'");
});

test("clerkFrontendApi reads the host from test and live keys and rejects anything else", () => {
	expect(clerkFrontendApi(clerkKey("cuddly-crab-4466.clerk.accounts.dev"))).toBe("https://cuddly-crab-4466.clerk.accounts.dev");
	expect(clerkFrontendApi(clerkKey("clerk.example.com", "pk_live_"))).toBe("https://clerk.example.com");
	expect(clerkFrontendApi(undefined)).toBeNull();
	expect(clerkFrontendApi("")).toBeNull();
	expect(clerkFrontendApi("sk_test_abc")).toBeNull();
	expect(clerkFrontendApi("pk_test_" + btoa("not a host$"))).toBeNull();
	expect(clerkFrontendApi("pk_test_" + btoa("evil.com; script-src *$"))).toBeNull();
	expect(clerkFrontendApi("pk_test_%%%")).toBeNull();
});
