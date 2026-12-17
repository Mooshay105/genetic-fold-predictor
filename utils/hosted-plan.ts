import { auth, clerkClient } from "@clerk/nextjs/server";
import { workDisabled } from "./features";

export type HostedPlan =
	| { plan: "pro" | "enterprise"; orgId: string; limit: number }
	| { plan: "none" | "unavailable" | "signed-out" | "select-org"; message: string };

const unavailable = { plan: "unavailable", message: "We can’t check your hosted plan right now. Please try again later." } as const;

/**
 * Reads the active organization's hosted allowance from trusted Clerk state.
 * @returns Only the plan and allowance, or guidance when no allowance can be granted.
 */
export async function currentHostedPlan(): Promise<HostedPlan> {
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
		if (session.has({ plan: "org:pro" })) return { plan: "pro", orgId, limit: 20 };
		return { plan: "none", message: "Choose a plan to use hosted predictions. You can still use your own fold-server." };
	} catch {
		return unavailable;
	}
}

/**
 * Checks the current organization again before reserving a hosted permit.
 * @param permit Server-generated permit bound to the intended organization.
 * @param reserve Trusted usage ledger function that atomically holds a slot.
 * @returns Permission to continue or a safe reason why reservation failed.
 */
export async function reservePlanSlot(
	permit: { orgId: string; permitId: string },
	reserve: (permit: { orgId: string; permitId: string }, limit: number) => Promise<boolean>,
) {
	if (workDisabled()) return { ok: false, message: "Work is temporarily unavailable." } as const;
	const plan = await currentHostedPlan();
	if ("message" in plan) return { ok: false, message: plan.message } as const;
	if (plan.orgId !== permit.orgId || !permit.permitId.trim()) return { ok: false, message: "Refresh your organization and try again." } as const;
	try {
		if (await reserve(permit, plan.limit)) return { ok: true } as const;
		return { ok: false, message: "No hosted slot is available. Check your organization’s seven-day allowance." } as const;
	} catch {
		return { ok: false, message: "We can’t check usage right now. Please try again later or contact support." } as const;
	}
}
