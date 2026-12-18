"use server";

import { clerkClient } from "@clerk/nextjs/server";
import { quotaDatabase } from "./quota-db";
import { finishUsage, holdUsage, setUsageCap, usageSummary, type UsagePeriod } from "./usage-budget";
import { usdCents, usagePrice } from "./usage-price";
import { workAccess } from "./work-access";
import {
	BillingRequestError, CUSTOMER_KEYS, billingConfig, invoiceUsage, recordUsage, stripeCheckout, stripeCustomer, stripePortal, stripeSubscription,
} from "./stripe-billing";

const unavailable = { ok: false, message: "Could not verify billing. Check the Stripe account and try again." } as const;
const usageUnavailable = { ok: false, message: "We can’t check usage right now. Please try again later or contact support." } as const;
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
		const budget = subscription?.active ? await readBudget(subscription.period && {
			...subscription.period, orgId, mode: admin.config.mode, subscription: subscription.id,
		}) : undefined;
		return {
			...(subscription?.cancelAt && { cancelAt: subscription.cancelAt }),
			...(budget !== undefined && { budget }),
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

/** Returns the period summary or null so storage failures never block the portal. */
async function readBudget(period?: UsagePeriod) {
	try {
		return period ? await usageSummary(quotaDatabase(), period) : null;
	} catch {
		return null;
	}
}

/** Rechecks the admin, bound customer and current metered period for a budget change or test event. */
async function budgetContext(orgId: string, testOnly: boolean) {
	const admin = await billingAdmin(orgId);
	if (!admin || admin.customer === undefined || (testOnly && admin.config.mode !== "test")) return null;
	const id = await stripeCustomer(admin.config, orgId, admin.customer);
	const subscription = await stripeSubscription(admin.config, orgId, id);
	if (!subscription?.active || !subscription.period) return null;
	const period = { ...subscription.period, orgId, mode: admin.config.mode, subscription: subscription.id };
	return { config: admin.config, id, period, subscription };
}

/** Sets an active organization's recurring hosted usage cap from a USD decimal entered by its admin. */
export async function saveUsageCap(orgId: string, input: string) {
	const cents = usdCents(input);
	if (cents === null) return { ok: false, message: "Enter a USD amount from 0 to 9,999,999.99 with up to two decimal places and no thousands separators." } as const;
	try {
		const context = await budgetContext(orgId, false);
		if (!context) return denied;
		await setUsageCap(quotaDatabase(), context.period, cents);
		return { ok: true, message: "Monthly usage cap saved." } as const;
	} catch (error) {
		return error instanceof BillingRequestError ? failure(error, "saving the cap") : usageUnavailable;
	}
}

/** Simulates a successful or failed reservation once per outcome per UTC day in test mode. */
export async function sendUsageSample(orgId: string, outcome: "success" | "failure" = "success") {
	if (outcome !== "success" && outcome !== "failure") return unavailable;
	try {
		const context = await budgetContext(orgId, true);
		if (!context) return unavailable;
		const { config, id, period } = context;
		const db = quotaDatabase();
		const now = Math.floor(Date.now() / 1000);
		const prefix = outcome === "failure" ? "pfp-fault-" : "pfp-sample-";
		const event = prefix + period.subscription + "-" + new Date(now * 1000).toISOString().slice(0, 10);
		const amount = usagePrice(100);
		await holdUsage(db, period, event, amount, now);
		const result = await finishUsage(db, period, event, outcome === "failure" ? { failed: true } : { billed: amount },
			(cents, created) => recordUsage(config, id, cents, event, created), now);
		if (outcome === "failure" && result === "released") {
			return { ok: true, message: "The simulated job failed. Its USD 1.50 hold was released without a charge." } as const;
		}
		if (result === "review") return { ok: false, message: "This sample needs an invoice check. No new charge was sent." } as const;
		if (result !== "reported") return { ok: false, message: "Sample blocked. Check your remaining cap and any pending charges." } as const;
		return { ok: true, message: "Today’s test usage was reported. Repeating it does not add another charge." } as const;
	} catch (error) {
		return error instanceof BillingRequestError ? failure(error, "reporting test usage") : usageUnavailable;
	}
}

/** Compares one organization's upcoming Stripe usage subtotal with confirmed meter events. */
export async function compareInvoice(orgId: string) {
	try {
		const context = await budgetContext(orgId, false);
		if (!context) return unavailable;
		const { config, id, period, subscription } = context;
		const subtotal = await invoiceUsage(config, id, subscription);
		const summary = await readBudget(period);
		if (!summary) return usageUnavailable;
		const difference = summary.reported !== subtotal;
		const totals = `Stripe shows USD ${(subtotal / 100).toFixed(2)} in usage. This site reported USD ${(summary.reported / 100).toFixed(2)}.`;
		if (summary.held || difference) return {
			ok: false, message: totals + " Check pending or earlier usage in Manage billing. Wait a few minutes before comparing again.",
		} as const;
		return { ok: true, message: totals + " Usage matches before tax and the monthly fee." } as const;
	} catch (error) {
		return error instanceof BillingRequestError ? failure(error, "checking invoice usage") :
			{ ok: false, message: "Unable to verify the upcoming invoice. Check Manage billing. No charge was sent." } as const;
	}
}
