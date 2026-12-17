import { auth } from "@clerk/nextjs/server";
import { workDisabled } from "./features";
import { QuotaKind, reserveQuota } from "./quota";
import { quotaDatabase } from "./quota-db";

const unavailable = { ok: false, status: 503, message: "Work is temporarily unavailable." } as const;

/**
 * Authenticates before reserving quota and fails closed on configuration or storage errors.
 * @param kind Category being charged.
 * @returns The trusted session or an error safe to send to the caller.
 */
export async function workAccess(kind: QuotaKind = "request") {
	const session = kind === "heartbeat" ? await auth({ acceptsToken: ["session_token", "api_key"] }) : await auth();
	if (!("userId" in session) || !session.userId) return { ok: false, status: 401, message: "Sign in to continue." } as const;
	const { userId, orgId } = session;
	if (workDisabled()) return unavailable;
	try {
		if (!(await reserveQuota(quotaDatabase(), kind, userId, orgId))) {
			return { ok: false, status: 429, message: "Rate limit or daily quota reached. Try again later." } as const;
		}
	} catch {
		return { ...unavailable, message: "We can’t check usage right now. Please try again later or contact support." };
	}
	const isAdmin = !!orgId && "orgRole" in session && session.orgRole === "org:admin";
	return { ok: true, userId, orgId: orgId ?? null, isAdmin } as const;
}
