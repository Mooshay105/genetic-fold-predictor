import { auth, clerkClient } from "@clerk/nextjs/server";
import { workDisabled } from "./features";

export type HostedPlan =
	| { plan: "pro"; orgId: string }
	| { plan: "enterprise"; orgId: string; limit: number }
	| { plan: "none" | "unavailable" | "signed-out" | "select-org"; message: string };

type ReadProSubscription = (orgId: string) => Promise<{ orgId: string; active: boolean } | null>;

const unavailable = { plan: "unavailable", message: "We can’t check your hosted plan right now. Please try again later." } as const;

/**
 * Checks the active organization for a negotiated contract or metered Pro subscription.
 * @param readPro Trusted server-side subscription lookup. Pro remains unavailable until connected.
 * @returns Only the plan and allowance, or guidance when no allowance can be granted.
 */
export async function currentHostedPlan(readPro?: ReadProSubscription): Promise<HostedPlan> {
	try {
		const session = await auth();
		if (!session.userId) return { plan: "signed-out", message: "Sign in to view hosted plans." };
		const orgId = session.orgId;
		if (!orgId) return { plan: "select-org", message: "Choose an organization to view hosted plans." };
		const client = await clerkClient();
		const org = await client.organizations.getOrganization({ organizationId: orgId });
		if (org.id !== orgId) return unavailable;
		const metadata = org.privateMetadata as Record<string, unknown>;
		if (metadata?.hostedPlan === "enterprise") {
			const limit = metadata.hostedWeeklyLimit;
			if (typeof limit !== "number" || !Number.isSafeInteger(limit) || limit < 1) return unavailable;
			return { plan: "enterprise", orgId, limit };
		}
		const subscription = await readPro?.(orgId);
		if (subscription && subscription.orgId !== orgId) return unavailable;
		if (subscription?.active === true) return { plan: "pro", orgId };
		return { plan: "none", message: "Choose a plan to use hosted predictions. You can still use your own fold-server." };
	} catch {
		return unavailable;
	}
}

/**
 * Reserves a weekly slot only for Enterprise. Pro requires a separate spending check.
 * @param permit Server-generated permit bound to the intended organization.
 * @param reserve Trusted usage ledger function that atomically holds a slot.
 * @param readPro Trusted server-side subscription lookup, if available.
 * @returns Permission to continue or a safe reason why reservation failed.
 */
export async function reserveEnterpriseSlot(
	permit: { orgId: string; permitId: string },
	reserve: (permit: { orgId: string; permitId: string }, limit: number) => Promise<boolean>,
	readPro?: ReadProSubscription,
) {
	if (workDisabled()) return { ok: false, message: "Work is temporarily unavailable." } as const;
	const plan = await currentHostedPlan(readPro);
	if ("message" in plan) return { ok: false, message: plan.message } as const;
	if (plan.orgId !== permit.orgId || !permit.permitId.trim()) return { ok: false, message: "Refresh your organization and try again." } as const;
	if (plan.plan === "pro") return { ok: false, message: "Metered Pro predictions are not available yet." } as const;
	try {
		if (await reserve(permit, plan.limit)) return { ok: true } as const;
		return { ok: false, message: "No hosted slot is available. Check your organization’s seven-day allowance." } as const;
	} catch {
		return { ok: false, message: "We can’t check usage right now. Please try again later or contact support." } as const;
	}
}
