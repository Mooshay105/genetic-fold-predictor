import { auth } from "@clerk/nextjs/server";
import { SCREENING_PAUSED, siteScreeningAvailable } from "./biosecurity";
import { workDisabled } from "./features";

const unavailable = { ok: false, status: 503, message: "Work is temporarily unavailable." } as const;

/**
 * Checks sign-in and the work kill switch for protected site actions.
 * @param kind Only the heartbeat also accepts a Clerk API key.
 * @returns The trusted session or an error safe to send to the caller.
 */
export async function workAccess(kind: "job" | "request" | "heartbeat" = "request") {
	const session = kind === "heartbeat" ? await auth({ acceptsToken: ["session_token", "api_key"] }) : await auth();
	if (!("userId" in session) || !session.userId) return { ok: false, status: 401, message: "Sign in to continue." } as const;
	const { userId, orgId } = session;
	if (workDisabled()) return unavailable;
	if (kind === "job" && !siteScreeningAvailable()) return { ok: false, status: 503, message: SCREENING_PAUSED } as const;
	const isAdmin = !!orgId && "orgRole" in session && session.orgRole === "org:admin";
	return { ok: true, userId, orgId: orgId ?? null, isAdmin } as const;
}
