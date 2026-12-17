import { clerkMiddleware } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";
import { contentSecurityPolicy, staticContentSecurityPolicy } from "./utils/csp";
import { APP_PATH, isPublicPage } from "./utils/site-url";

const STATIC_POLICY = staticContentSecurityPolicy({
	clerkPublishableKey: process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
	posthog: Boolean(process.env.NEXT_PUBLIC_POSTHOG_KEY),
});

export default clerkMiddleware(async (auth, request) => {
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

export const config = {
	matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)", "/(api|trpc)(.*)"],
};
