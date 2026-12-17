import { clerkMiddleware } from "@clerk/nextjs/server";
import { flagsClient } from "@vercel/flags-core";
import { NextFetchEvent, NextRequest, NextResponse } from "next/server";
import { maintenanceEnabled, maintenanceResponse } from "./utils/maintenance";
import { contentSecurityPolicy, staticContentSecurityPolicy } from "./utils/csp";
import { APP_PATH, isPublicPage } from "./utils/site-url";

const STATIC_POLICY = staticContentSecurityPolicy({
	clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
	posthog: Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY),
});

const withClerk = clerkMiddleware(async (auth, request) => {
	const { pathname } = request.nextUrl;
	if (isPublicPage(pathname)) {
		if (pathname === "/" && (await auth()).userId) {
			const url = request.nextUrl.clone();
			url.pathname = APP_PATH;
			return NextResponse.redirect(url);
		}
		const response = NextResponse.next();
		response.headers.set("Content-Security-Policy", STATIC_POLICY);
		return response;
	}
	const nonce = btoa(crypto.randomUUID());
	const policy = contentSecurityPolicy(nonce);
	const headers = new Headers(request.headers);
	headers.set("x-nonce", nonce);
	headers.set("Content-Security-Policy", policy);
	const response = NextResponse.next({ request: { headers } });
	response.headers.set("Content-Security-Policy", policy);
	return response;
});

export default async function proxy(request: NextRequest, event: NextFetchEvent) {
	if (await maintenanceEnabled(process.env, (key, fallback) => flagsClient.evaluate(key, fallback))) {
		return maintenanceResponse(request.nextUrl.pathname, request.method);
	}
	return withClerk(request, event);
}

export const config = {
	matcher: ["/((?!_next/static/|_next/image$|icon\\.svg$|apple-icon$).*)"],
};
