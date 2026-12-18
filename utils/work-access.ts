import { auth } from "@clerk/nextjs/server";
import { SCREENING_PAUSED, siteScreeningAvailable } from "./biosecurity";
import { workDisabled } from "./features";
import { predictionsEnabled } from "./prediction-control";
import { reserveHeartbeat } from "./quota";
import { quotaDatabase } from "./quota-db";

const unavailable = { ok: false, status: 503, message: "Work is temporarily unavailable." } as const;

/**
 * Checks work access. Only heartbeat requests use the shared API rate limiter.
 * @param kind Protected operation. Only heartbeats accept Clerk API keys.
 * @returns The trusted session or an error safe to send to the caller.
 */
export async function workAccess(kind: "job" | "request" | "heartbeat" = "request") {
	const session = kind === "heartbeat" ? await auth({ acceptsToken: ["session_token", "api_key"] }) : await auth();
	if (!("userId" in session) || !session.userId) return { ok: false, status: 401, message: "Sign in to continue." } as const;
	const { userId, orgId } = session;
	if (workDisabled()) return unavailable;
	if (kind === "job" && (!siteScreeningAvailable() || !(await predictionsEnabled()))) return { ok: false, status: 503, message: SCREENING_PAUSED } as const;
	try {
		if (kind === "heartbeat" && !(await reserveHeartbeat(quotaDatabase(), userId, orgId))) {
			return { ok: false, status: 429, message: "Rate limit or daily quota reached. Try again later." } as const;
		}
	} catch {
		return { ...unavailable, message: "We can’t check usage right now. Please try again later or contact support." };
	}
	const isAdmin = !!orgId && "orgRole" in session && session.orgRole === "org:admin";
	return { ok: true, userId, orgId: orgId ?? null, isAdmin } as const;
}
