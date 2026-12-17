"use server";

import { clerkClient } from "@clerk/nextjs/server";
import { workAccess } from "./work-access";
import { sandboxCheckout, sandboxCustomer, sandboxEnabled, sandboxSample, sandboxSubscription } from "./stripe-sandbox";

const CUSTOMER_KEY = "pfpStripeSandboxCustomerId";
const unavailable = { ok: false, message: "Could not verify sandbox billing. Check the test account and try again." } as const;
const denied = { ok: false, message: "Select the same organization and sign in as its admin to use sandbox billing." } as const;

/**
 * Rechecks the admin, organization and contract before each read or mutation.
 * @param expectedOrgId Organization displayed when the action was requested.
 * @returns The verified organization and its private customer binding, or null when blocked.
 */
async function billingAdmin(expectedOrgId: string) {
	if (!sandboxEnabled() || !expectedOrgId) return null;
	const access = await workAccess();
	if (!access.ok || !access.isAdmin || access.orgId !== expectedOrgId) return null;
	const client = await clerkClient();
	const org = await client.organizations.getOrganization({ organizationId: expectedOrgId });
	if (org.id !== expectedOrgId || org.privateMetadata?.hostedPlan === "enterprise") return null;
	return { client, orgId: org.id, name: org.name, customer: org.privateMetadata?.[CUSTOMER_KEY] };
}

/**
 * Returns sandbox billing status without exposing private metadata or granting hosted access.
 * @param orgId Selected Clerk organization.
 * @returns The organization name and verified subscription state or a safe message.
 */
export async function sandboxStatus(orgId: string) {
	try {
		const admin = await billingAdmin(orgId);
		if (!admin) return denied;
		const id = admin.customer === undefined ? null : await sandboxCustomer(orgId, admin.customer);
		const active = id !== null && (await sandboxSubscription(orgId, id)) !== null;
		return { ok: true, name: admin.name, active } as const;
	} catch {
		return unavailable;
	}
}

/**
 * Opens a test checkout for an organization admin. Only this action can create a customer.
 * @param orgId Organization shown on the billing page.
 * @returns A verified Stripe checkout destination or a safe error.
 */
export async function startSandboxCheckout(orgId: string) {
	try {
		const admin = await billingAdmin(orgId);
		if (!admin) return denied;
		const id = await sandboxCustomer(orgId, admin.customer);
		if (admin.customer === undefined) {
			const saved = await admin.client.organizations.updateOrganizationMetadata(orgId, {
				privateMetadata: { [CUSTOMER_KEY]: id },
			});
			if (saved.id !== orgId || saved.privateMetadata?.[CUSTOMER_KEY] !== id) return unavailable;
		}
		return { ok: true, url: await sandboxCheckout(orgId, id) } as const;
	} catch {
		return unavailable;
	}
}

/**
 * Sends one fixed demonstration charge for an active sandbox subscription.
 * @param orgId Organization shown on the billing page.
 * @returns A safe acknowledgement or an error.
 */
export async function sendSandboxSample(orgId: string) {
	try {
		const admin = await billingAdmin(orgId);
		if (!admin || admin.customer === undefined) return denied;
		const id = await sandboxCustomer(orgId, admin.customer);
		const subscription = await sandboxSubscription(orgId, id);
		if (!subscription) return unavailable;
		await sandboxSample(id, subscription);
		return { ok: true, message: "Stripe accepted today’s sample. Allow a few minutes for the upcoming invoice to update." } as const;
	} catch {
		return unavailable;
	}
}
