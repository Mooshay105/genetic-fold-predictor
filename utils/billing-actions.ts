"use server";

import { clerkClient } from "@clerk/nextjs/server";
import { workAccess } from "./work-access";
import {
	BillingRequestError, CUSTOMER_KEYS, billingConfig, recordUsage, stripeCheckout, stripeCustomer, stripePortal, stripeSubscription,
} from "./stripe-billing";

const unavailable = { ok: false, message: "Could not verify billing. Check the Stripe account and try again." } as const;
const denied = { ok: false, message: "Select the same organization and sign in as its admin to manage billing." } as const;

/**
 * Identifies the failed step without forwarding raw provider or validation errors.
 * @param error Caught server error.
 * @param step Fixed operation label.
 * @returns An admin-safe failure.
 */
function failure(error: unknown, step: string) {
	const message = error instanceof BillingRequestError ? error.message :
		`Could not verify billing while ${step}. Check the Stripe account and try again.`;
	if (process.env.NODE_ENV === "development") console.warn("[billing]", message);
	return { ok: false, message } as const;
}

/**
 * Rechecks the configuration, admin, organization and contract before each read or mutation.
 * @param expectedOrgId Organization displayed when the action was requested.
 * @returns The verified organization and its private customer binding, or null when blocked.
 */
async function billingAdmin(expectedOrgId: string) {
	const config = billingConfig();
	if (!config || !expectedOrgId) return null;
	const access = await workAccess();
	if (!access.ok || !access.isAdmin || access.orgId !== expectedOrgId) return null;
	const client = await clerkClient();
	const org = await client.organizations.getOrganization({ organizationId: expectedOrgId });
	if (org.id !== expectedOrgId || org.privateMetadata?.hostedPlan === "enterprise") return null;
	const key = CUSTOMER_KEYS[config.mode];
	return { config, client, key, orgId: org.id, name: org.name, customer: org.privateMetadata?.[key] };
}

/**
 * Returns billing status without exposing private metadata or granting hosted access.
 * @param orgId Selected Clerk organization.
 * @returns The organization name, mode and subscription state, or a safe message.
 */
export async function billingStatus(orgId: string) {
	let step = "checking organization access";
	try {
		const admin = await billingAdmin(orgId);
		if (!admin) return denied;
		step = "verifying the Stripe customer";
		const id = admin.customer === undefined ? null : await stripeCustomer(admin.config, orgId, admin.customer);
		step = "checking the subscription";
		const subscription = id === null ? null : await stripeSubscription(admin.config, orgId, id);
		return {
			ok: true, name: admin.name, mode: admin.config.mode, customer: id !== null,
			status: subscription?.status ?? null, active: subscription?.active === true,
		} as const;
	} catch (error) {
		return failure(error, step);
	}
}

/**
 * Opens Checkout for an organization admin. Only this action can create a customer.
 * @param orgId Organization shown on the billing page.
 * @returns A verified Stripe Checkout destination or a safe error.
 */
export async function startCheckout(orgId: string) {
	let step = "checking organization access";
	try {
		const admin = await billingAdmin(orgId);
		if (!admin) return denied;
		step = "verifying the Stripe customer";
		const id = await stripeCustomer(admin.config, orgId, admin.customer);
		if (admin.customer === undefined) {
			step = "saving the customer link in Clerk";
			const saved = await admin.client.organizations.updateOrganizationMetadata(orgId, {
				privateMetadata: { [admin.key]: id },
			});
			if (saved.id !== orgId || saved.privateMetadata?.[admin.key] !== id) return failure(null, step);
		}
		step = "validating the Stripe checkout";
		return { ok: true, url: await stripeCheckout(admin.config, orgId, id) } as const;
	} catch (error) {
		return failure(error, step);
	}
}

/**
 * Opens Stripe's customer portal for an organization that already has a customer.
 * @param orgId Organization shown on the billing page.
 * @returns A verified portal destination or a safe error.
 */
export async function openBillingPortal(orgId: string) {
	let step = "checking organization access";
	try {
		const admin = await billingAdmin(orgId);
		if (!admin || admin.customer === undefined) return denied;
		step = "verifying the Stripe customer";
		const id = await stripeCustomer(admin.config, orgId, admin.customer);
		step = "opening the billing portal";
		return { ok: true, url: await stripePortal(admin.config, id) } as const;
	} catch (error) {
		return failure(error, step);
	}
}

/**
 * Sends one fixed USD 1.50 test charge per subscription per UTC day. Test mode only.
 * @param orgId Organization shown on the billing page.
 * @returns A safe acknowledgement or an error.
 */
export async function sendUsageSample(orgId: string) {
	let step = "checking organization access";
	try {
		const admin = await billingAdmin(orgId);
		if (!admin || admin.config.mode !== "test" || admin.customer === undefined) return denied;
		step = "verifying the Stripe customer";
		const id = await stripeCustomer(admin.config, orgId, admin.customer);
		step = "checking the subscription";
		const subscription = await stripeSubscription(admin.config, orgId, id);
		if (!subscription?.active) return unavailable;
		step = "confirming the sample usage";
		await recordUsage(admin.config, id, 150, "pfp-sample-" + subscription.id + "-" + new Date().toISOString().slice(0, 10));
		return { ok: true, message: "Stripe accepted today’s sample. Allow a few minutes for the upcoming invoice to update." } as const;
	} catch (error) {
		return failure(error, step);
	}
}
