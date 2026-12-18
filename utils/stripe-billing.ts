import { z } from "zod";
import { siteUrl } from "./site-url";

const API = "https://api.stripe.com/v1";
const OWNER = "pfp_clerk_org";
const DEFAULT_METER = "pfp_prediction_cents";
const ACTIVE = ["active", "trialing"];
const customerId = z.string().regex(/^cus_[A-Za-z0-9]+$/);

/** The Stripe settings the site reads from its environment. */
export type Environment = Record<string, string | undefined>;

/** Whether Stripe is in test mode (sandbox keys, no real money) or live mode. */
export type BillingMode = "test" | "live";

/** A complete, validated Stripe configuration for one mode. */
export type BillingConfig = {
	/** Test or live, taken from the secret key's prefix. */
	mode: BillingMode;
	/** Secret or restricted API key. Never sent to the browser. */
	key: string;
	/** Monthly Pro fee price ID: USD 10, licensed, quantity 1. */
	pro: string;
	/** Metered usage price ID: USD 0.01 per meter unit. */
	usage: string;
	/** Event name of the Stripe meter behind the usage price. */
	meter: string;
	/** Origin that Checkout and the customer portal return to. */
	origin: URL;
};

/** The subscription state the billing page shows. */
export type SubscriptionState = { id: string; status: string; active: boolean; cancelAt?: number; period?: { start: number; end: number } };

/** Organization metadata fields holding the Stripe customer, kept apart per mode. */
export const CUSTOMER_KEYS: Record<BillingMode, string> = {
	test: "pfpStripeSandboxCustomerId",
	live: "pfpStripeCustomerId",
};

/**
 * Parses an http(s) origin, allowing plain http only for this machine.
 * @param text Configured origin, or empty.
 * @returns The origin, or null when it is missing or unsafe.
 */
function returnOrigin(text: string | undefined): URL | null {
	if (!text) return null;
	try {
		const url = new URL(text);
		const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
		if (url.username || url.password || !(url.protocol === "https:" || (local && url.protocol === "http:"))) return null;
		return new URL(url.origin);
	} catch {
		return null;
	}
}

/**
 * Reads and checks the Stripe settings. Live keys need `STRIPE_LIVE_PAYMENTS=1`
 * on the production deployment; test keys are refused there, so nobody can get
 * Pro with a test card on the public site.
 * @param env Server environment.
 * @returns The configuration, or null when billing is off or misconfigured.
 */
export function billingConfig(env: Environment = process.env): BillingConfig | null {
	const key = env.STRIPE_SECRET_KEY?.trim() ?? "";
	const match = /^(?:sk|rk)_(test|live)_[A-Za-z0-9]+$/.exec(key);
	const pro = env.STRIPE_PRO_PRICE_ID?.trim() ?? "";
	const usage = env.STRIPE_USAGE_PRICE_ID?.trim() ?? "";
	const meter = env.STRIPE_USAGE_METER?.trim() || DEFAULT_METER;
	if (!match || !/^price_[A-Za-z0-9]+$/.test(pro) || !/^price_[A-Za-z0-9]+$/.test(usage) || pro === usage) return null;
	if (!/^[a-z0-9_]{1,100}$/.test(meter)) return null;
	const mode = match[1] as BillingMode;
	const production = env.VERCEL_ENV === "production";
	if (mode === "live" && (!production || env.STRIPE_LIVE_PAYMENTS !== "1")) return null;
	if (mode === "test" && production) return null;
	const origin = env.STRIPE_RETURN_ORIGIN ? returnOrigin(env.STRIPE_RETURN_ORIGIN) : returnOrigin(siteUrl(env).origin);
	if (!origin) return null;
	return { mode, key, pro, usage, meter, origin };
}

/** A Stripe failure whose message is safe to show an organization admin. */
export class BillingRequestError extends Error {}

const operations = {
	"/invoices/create_preview": "checking the upcoming invoice",
	"/customers": "creating the customer",
	"/checkout/sessions": "creating Checkout",
	"/billing/meter_events": "recording usage",
	"/billing_portal/sessions": "opening the billing portal",
	"/subscriptions": "checking subscriptions",
};

/**
 * Describes a failed API call using only fixed labels and the HTTP status.
 * @param path Internal endpoint, possibly containing private identifiers.
 * @param response Rejected Stripe response, absent on transport errors.
 * @returns A safe error without the URL, body, customer or key.
 */
async function requestError(path: string, response?: Response) {
	const endpoint = path.split("?")[0];
	const step = path.startsWith("/customers/") ? "checking the customer" :
		path.startsWith("/checkout/sessions?") ? "checking existing checkouts" : operations[endpoint as keyof typeof operations];
	if (!response) return new BillingRequestError(`Could not reach Stripe while ${step}. Try again shortly.`);
	const status = response.status;
	const details = await response.json().catch(() => null);
	const param = details?.error?.param;
	const field = typeof param === "string" && [
		"adaptive_pricing", "adaptive_pricing[enabled]", "customer", "success_url", "cancel_url", "return_url", "line_items",
		"line_items[0][price]", "line_items[1][price]", "subscription_data", "event_name", "currency",
	].includes(param) ? " Check " + param + "." : "";
	const reason = status === 401 ? " Check that the Stripe key is valid." :
		status === 403 ? " Check the restricted key’s permissions in Stripe." :
		status === 429 || status >= 500 ? " Try again shortly." :
		details?.error?.code === "resource_missing" ? " Check that the prices and customer belong to the same Stripe account and mode." :
		field || " See the failed request in Stripe Workbench.";
	return new BillingRequestError(`Stripe returned ${status} while ${step}.${reason}`);
}

/**
 * Sends a bounded Stripe v1 request. Never forward provider diagnostics or visitor headers.
 * @param config Validated configuration.
 * @param path Internal API path.
 * @param write Form data and a stable key for a retryable write.
 * @returns Untrusted JSON for the caller to validate.
 */
async function stripe(config: BillingConfig, path: string, write?: { fields: Record<string, string>; key: string }): Promise<unknown> {
	const response = await fetch(API + path, {
		method: write ? "POST" : "GET",
		headers: {
			Authorization: "Bearer " + config.key,
			"Stripe-Version": "2026-11-18.endive",
			...(write && { "Idempotency-Key": write.key }),
		},
		body: write ? new URLSearchParams(write.fields) : undefined,
		cache: "no-store",
		redirect: "error",
		signal: AbortSignal.timeout(8000),
	}).catch(async () => { throw await requestError(path); });
	if (!response.ok) throw await requestError(path, response);
	return response.json();
}

/**
 * Builds the response schemas for one mode, so test objects never pass in live mode and back.
 * @param config Validated configuration.
 * @returns Zod schemas for the Stripe objects the site reads.
 */
function schemas(config: BillingConfig) {
	const livemode = z.literal(config.mode === "live");
	const price = z.object({
		id: z.string(), livemode, currency: z.literal("usd"), unit_amount: z.number(),
		recurring: z.object({ interval: z.literal("month"), interval_count: z.literal(1), usage_type: z.string() }),
	});
	return {
		customer: z.object({ id: customerId, livemode, metadata: z.record(z.string(), z.string()) }),
		subscription: z.object({
			id: z.string().regex(/^sub_[A-Za-z0-9]+$/), customer: customerId, livemode,
			cancel_at: z.number().int().positive().nullish(), cancel_at_period_end: z.boolean().optional(),
			status: z.string(), metadata: z.record(z.string(), z.string()),
			items: z.object({ has_more: z.literal(false), data: z.array(z.object({
				price, quantity: z.number().nullish(),
				current_period_start: z.number().int().positive().optional(),
				current_period_end: z.number().int().positive().optional(),
			})) }),
		}),
		checkout: z.object({
			id: z.string().regex(config.mode === "live" ? /^cs_live_[A-Za-z0-9]+$/ : /^cs_test_[A-Za-z0-9]+$/),
			customer: customerId, livemode, mode: z.literal("subscription"), client_reference_id: z.string(),
			status: z.enum(["open", "complete", "expired"]), url: z.string().nullable(),
		}),
		portal: z.object({ customer: customerId, livemode, url: z.string() }),
		meterEvent: z.object({ livemode, event_name: z.literal(config.meter), identifier: z.string(), payload: z.record(z.string(), z.string()) }),
	};
}

/**
 * Accepts only a direct HTTPS link on the expected Stripe host.
 * @param text URL returned by Stripe.
 * @param host Expected hostname.
 * @returns The URL to redirect the admin to.
 */
function stripeUrl(text: string, host: string): string {
	const url = new URL(text);
	if (url.protocol !== "https:" || url.host !== host || url.username || url.password) {
		throw new BillingRequestError(`Stripe must use https://${host}. The redirect was blocked.`);
	}
	return url.href;
}

/**
 * Resolves the organization's own Stripe customer, verifying both sides of the binding.
 * @param config Validated configuration.
 * @param orgId Active Clerk organization.
 * @param storedId Private Clerk customer reference, absent only for first checkout.
 * @returns The verified customer ID.
 */
export async function stripeCustomer(config: BillingConfig, orgId: string, storedId: unknown): Promise<string> {
	const existing = storedId === undefined ? undefined : customerId.parse(storedId);
	const result = schemas(config).customer.parse(existing ? await stripe(config, "/customers/" + existing) : await stripe(config, "/customers", {
		fields: { ["metadata[" + OWNER + "]"]: orgId },
		key: "pfp-customer-" + config.mode + "-" + orgId,
	}));
	if ((existing && existing !== result.id) || result.metadata[OWNER] !== orgId) throw new Error("Customer mismatch");
	return result.id;
}

/**
 * Reads the customer's current subscription straight from Stripe, so cancellations
 * and failed payments show without webhooks.
 * @param config Validated configuration.
 * @param orgId Active organization ID.
 * @param id Verified Stripe customer ID.
 * @returns The subscription and whether it grants Pro, or null when there is none.
 */
export async function stripeSubscription(config: BillingConfig, orgId: string, id: string): Promise<SubscriptionState | null> {
	const list = z.object({ has_more: z.literal(false), data: z.array(schemas(config).subscription).max(1) }).parse(
		await stripe(config, "/subscriptions?customer=" + customerId.parse(id) + "&limit=2"),
	);
	const sub = list.data[0];
	if (!sub) return null;
	const items = sub.items.data;
	const fixed = items.find((item) => item.price.id === config.pro);
	const metered = items.find((item) => item.price.id === config.usage);
	if (sub.customer !== id || sub.metadata[OWNER] !== orgId || items.length !== 2 ||
		fixed?.quantity !== 1 || fixed.price.unit_amount !== 1000 || fixed.price.recurring.usage_type !== "licensed" ||
		metered?.price.unit_amount !== 1 || metered.price.recurring.usage_type !== "metered") {
		throw new BillingRequestError("Check the subscription and both prices in Stripe.");
	}
	const { current_period_start: start, current_period_end: end } = metered;
	const now = Math.floor(Date.now() / 1000);
	const period = start && end && start <= now && now < end ? { start, end } : undefined;
	const cancelAt = sub.cancel_at ?? (sub.cancel_at_period_end ? end : undefined);
	const active = ACTIVE.includes(sub.status) && (!cancelAt || now < cancelAt);
	return { id: sub.id, status: sub.status, active, ...(period && { period }), ...(cancelAt && { cancelAt }) };
}

/**
 * Reuses an open session and refuses a second subscription.
 * @param config Validated configuration.
 * @param orgId Verified organization ID.
 * @param id Its dedicated Stripe customer ID.
 * @returns A hosted Stripe Checkout URL for both prices.
 */
export async function stripeCheckout(config: BillingConfig, orgId: string, id: string): Promise<string> {
	const { checkout } = schemas(config);
	const returnUrl = config.origin.origin + "/app/billing";
	const sessions = z.object({ data: z.array(checkout).max(1) }).parse(
		await stripe(config, "/checkout/sessions?customer=" + customerId.parse(id) + "&limit=1"),
	);
	const last = sessions.data[0];
	if (last && (last.customer !== id || last.client_reference_id !== orgId)) throw new Error("Checkout mismatch");
	if (await stripeSubscription(config, orgId, id)) {
		throw new BillingRequestError("This organization already has a subscription. Use Manage billing to change it.");
	}
	const session = last?.status === "open" ? last : checkout.parse(await stripe(config, "/checkout/sessions", {
		key: "pfp-checkout-" + id + "-" + (last?.id ?? "initial"),
		fields: {
			mode: "subscription", customer: id, client_reference_id: orgId,
			["subscription_data[metadata][" + OWNER + "]"]: orgId,
			"adaptive_pricing[enabled]": "false",
			"line_items[0][price]": config.pro, "line_items[0][quantity]": "1",
			"line_items[1][price]": config.usage,
			success_url: returnUrl, cancel_url: returnUrl,
		},
	}));
	if (session.customer !== id || session.client_reference_id !== orgId || session.status !== "open" || !session.url) {
		throw new Error("Invalid checkout");
	}
	return stripeUrl(session.url, "checkout.stripe.com");
}

/**
 * Opens Stripe's customer portal, where admins change cards, see invoices and cancel.
 * @param config Validated configuration.
 * @param id Verified Stripe customer ID.
 * @returns The portal URL.
 */
export async function stripePortal(config: BillingConfig, id: string): Promise<string> {
	const portal = schemas(config).portal.parse(await stripe(config, "/billing_portal/sessions", {
		key: "pfp-portal-" + id + "-" + crypto.randomUUID(),
		fields: { customer: customerId.parse(id), return_url: config.origin.origin + "/app/billing" },
	}));
	if (portal.customer !== id) throw new Error("Portal mismatch");
	return stripeUrl(portal.url, "billing.stripe.com");
}

/**
 * Records billable usage on the customer's meter. Retries reuse the same identifier and timestamp.
 * @param config Validated configuration.
 * @param id Verified Stripe customer ID.
 * @param cents Amount to bill in US cents, markup included.
 * @param identifier Unique, stable ID for this charge, such as the job permit.
 * @param timestamp Original event time in Unix seconds.
 * @returns Nothing after Stripe acknowledges the event.
 */
export async function recordUsage(config: BillingConfig, id: string, cents: number, identifier: string, timestamp: number): Promise<void> {
	if (!Number.isSafeInteger(timestamp) || timestamp < 1 || !Number.isSafeInteger(cents) || cents < 1 || !/^[A-Za-z0-9_-]{1,100}$/.test(identifier)) throw new Error("Invalid usage");
	const value = String(cents);
	const result = schemas(config).meterEvent.parse(await stripe(config, "/billing/meter_events", {
		key: identifier,
		fields: { event_name: config.meter, identifier, timestamp: String(timestamp), "payload[stripe_customer_id]": customerId.parse(id), "payload[value]": value },
	}));
	if (result.identifier !== identifier || result.payload.stripe_customer_id !== id || result.payload.value !== value) {
		throw new Error("Usage mismatch");
	}
}

/**
 * Reads the upcoming Stripe invoice for a verified customer and subscription.
 * @param config Trusted Stripe settings.
 * @param id Bound customer ID.
 * @param subscription Active subscription and metered period.
 * @returns The matching USD usage subtotal in cents. Unrelated or partial invoices are refused.
 */
export async function invoiceUsage(config: BillingConfig, id: string, subscription: SubscriptionState) {
	if (!subscription.active || !subscription.period) throw new BillingRequestError("Refresh the subscription before comparing usage.");
	const { start, end } = subscription.period;
	const invoice = z.object({
		object: z.literal("invoice"), customer: z.literal(id), currency: z.literal("usd"),
		livemode: z.literal(config.mode === "live"),
		parent: z.object({ subscription_details: z.object({ subscription: z.literal(subscription.id) }) }),
		lines: z.object({ has_more: z.literal(false), data: z.array(z.object({
			currency: z.literal("usd"), subtotal: z.number().int().nonnegative(),
			period: z.object({ start: z.number().int(), end: z.number().int() }),
			pricing: z.object({ price_details: z.object({ price: z.string() }) }),
			parent: z.object({ subscription_item_details: z.object({ proration: z.literal(false) }) }),
		})) }),
	}).parse(await stripe(config, "/invoices/create_preview", {
		key: "pfp-invoice-" + crypto.randomUUID(),
		fields: { customer: customerId.parse(id), subscription: subscription.id },
	}));
	const usage = invoice.lines.data.filter(line => line.pricing.price_details.price === config.usage);
	if (usage.length !== 1 || usage[0].period.start !== start || usage[0].period.end !== end) {
		throw new BillingRequestError("The preview doesn’t have one matching usage line yet. Check Manage billing.");
	}
	return usage[0].subtotal;
}
