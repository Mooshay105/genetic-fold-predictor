import { z } from "zod";
import { LOCAL_SITE_URL } from "./site-url";

const PRO = "price_1UnccPLjqpwoUGt3m8DRZP2J";
const USAGE = "price_1UnchWLjqpwoUGt3M9b543UY";
const METER = "pfp_prediction_cents";
const API = "https://api.stripe.com/v1";
const OWNER = "pfp_clerk_org";
const customerId = z.string().regex(/^cus_[A-Za-z0-9]+$/);
const customer = z.object({ id: customerId, livemode: z.literal(false), metadata: z.record(z.string(), z.string()) });
const price = z.object({
	id: z.string(), livemode: z.literal(false), currency: z.literal("usd"), unit_amount: z.number(),
	recurring: z.object({ interval: z.literal("month"), interval_count: z.literal(1), usage_type: z.string() }),
});
const subscription = z.object({
	id: z.string().regex(/^sub_[A-Za-z0-9]+$/), customer: customerId, livemode: z.literal(false),
	status: z.string(), metadata: z.record(z.string(), z.string()),
	items: z.object({ has_more: z.literal(false), data: z.array(z.object({ price, quantity: z.number().nullish() })) }),
});
const checkout = z.object({
	id: z.string().regex(/^cs_test_[A-Za-z0-9]+$/), customer: customerId, livemode: z.literal(false),
	mode: z.literal("subscription"), client_reference_id: z.string(), status: z.enum(["open", "complete", "expired"]),
	url: z.string().nullable(),
});

type Environment = Record<string, string | undefined>;

/**
 * Checks local development mode and the isolated Stripe and Clerk test credentials.
 * @param env Server environment.
 * @returns True only when an administrator explicitly enabled the sandbox.
 */
export function sandboxEnabled(env: Environment = process.env): boolean {
	return (env.NODE_ENV === "development" || env.NODE_ENV === "test") && !env.VERCEL &&
		env.STRIPE_SANDBOX_ENABLED === "1" && env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY?.startsWith("pk_test_") === true &&
		/^(sk|rk)_test_[a-zA-Z0-9]+$/.test(env.STRIPE_SANDBOX_SECRET_KEY ?? "");
}

export class SandboxRequestError extends Error {}

const operations = {
	"/customers": "creating the customer",
	"/checkout/sessions": "creating Checkout",
	"/billing/meter_events": "recording usage",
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
	if (!response) return new SandboxRequestError(`Could not reach Stripe while ${step}. Try again shortly.`);
	const status = response.status;
	const details = await response.json().catch(() => null);
	const param = details?.error?.param;
	const field = typeof param === "string" && [
		"adaptive_pricing", "adaptive_pricing[enabled]", "customer", "success_url", "cancel_url", "line_items",
		"line_items[0][price]", "line_items[1][price]", "subscription_data", "event_name", "currency",
	].includes(param) ? " Check " + param + "." : "";
	const reason = status === 401 ? " Check that the sandbox key is valid." :
		status === 403 ? " Check the restricted key’s permissions in Stripe." :
		status === 429 || status >= 500 ? " Try again shortly." :
		details?.error?.code === "resource_missing" ? " Check that the prices and customer belong to the same sandbox." :
		field || " See the failed request in Stripe Workbench.";
	return new SandboxRequestError(`Stripe returned ${status} while ${step}.${reason}`);
}

/**
 * Sends a bounded Stripe v1 request. Never forward provider diagnostics or visitor headers.
 * @param path Internal API path.
 * @param write Form data and a stable key for a retryable write.
 * @returns Untrusted JSON for the caller to validate.
 */
async function stripe(path: string, write?: { fields: Record<string, string>; key: string }): Promise<unknown> {
	if (!sandboxEnabled()) throw new Error("Sandbox disabled");
	const response = await fetch(API + path, {
		method: write ? "POST" : "GET",
		headers: {
			Authorization: "Bearer " + process.env.STRIPE_SANDBOX_SECRET_KEY,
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
 * Resolves a dedicated sandbox customer, verifying both sides of the organization binding.
 * @param orgId Active Clerk organization.
 * @param storedId Private Clerk customer reference, absent only for first checkout.
 * @returns The verified test customer ID.
 */
export async function sandboxCustomer(orgId: string, storedId: unknown): Promise<string> {
	const existing = storedId === undefined ? undefined : customerId.parse(storedId);
	const result = customer.parse(existing ? await stripe("/customers/" + existing) : await stripe("/customers", {
		fields: { ["metadata[" + OWNER + "]"]: orgId },
		key: "pfp-customer-" + orgId,
	}));
	if ((existing && existing !== result.id) || result.metadata[OWNER] !== orgId) throw new Error("Customer mismatch");
	return result.id;
}

/**
 * Checks the current non-cancelled subscriptions for a dedicated customer.
 * @param orgId Active organization ID.
 * @param id Verified Stripe customer ID.
 * @returns A verified active Pro subscription ID or null when no subscription exists.
 */
export async function sandboxSubscription(orgId: string, id: string): Promise<string | null> {
	const list = z.object({ has_more: z.literal(false), data: z.array(subscription).max(1) }).parse(
		await stripe("/subscriptions?customer=" + customerId.parse(id) + "&limit=2"),
	);
	const sub = list.data[0];
	if (!sub) return null;
	const items = sub.items.data;
	const fixed = items.find((item) => item.price.id === PRO);
	const metered = items.find((item) => item.price.id === USAGE);
	if (sub.customer !== id || sub.metadata[OWNER] !== orgId || sub.status !== "active" || items.length !== 2 ||
		fixed?.quantity !== 1 || fixed.price.unit_amount !== 1000 || fixed.price.recurring.usage_type !== "licensed" ||
		metered?.price.unit_amount !== 1 || metered.price.recurring.usage_type !== "metered") {
		throw new SandboxRequestError("Check the subscription status and both prices in the Stripe sandbox.");
	}
	return sub.id;
}

/**
 * Reuses an open session and refuses duplicate or unresolved subscriptions.
 * @param orgId Verified organization ID.
 * @param id Its dedicated sandbox customer ID.
 * @returns A hosted Stripe Checkout URL for the two sandbox prices.
 */
export async function sandboxCheckout(orgId: string, id: string): Promise<string> {
	const origin = new URL(process.env.STRIPE_SANDBOX_ORIGIN || LOCAL_SITE_URL);
	if (!["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname) || !["http:", "https:"].includes(origin.protocol)) {
		throw new Error("Use a local return URL");
	}
	const returnUrl = origin.origin + "/app/billing";
	const sessions = z.object({ data: z.array(checkout).max(1) }).parse(
		await stripe("/checkout/sessions?customer=" + customerId.parse(id) + "&limit=1"),
	);
	const last = sessions.data[0];
	if (last && (last.customer !== id || last.client_reference_id !== orgId)) throw new Error("Checkout mismatch");
	if (await sandboxSubscription(orgId, id)) throw new SandboxRequestError("This organization already has a test subscription. Refresh billing status.");
	const session = last?.status === "open" ? last : checkout.parse(await stripe("/checkout/sessions", {
		key: "pfp-checkout-" + id + "-" + (last?.id ?? "initial"),
		fields: {
			mode: "subscription", customer: id, client_reference_id: orgId,
			["subscription_data[metadata][" + OWNER + "]"]: orgId,
			"adaptive_pricing[enabled]": "false",
			"line_items[0][price]": PRO, "line_items[0][quantity]": "1",
			"line_items[1][price]": USAGE,
			success_url: returnUrl, cancel_url: returnUrl,
		},
	}));
	if (session.customer !== id || session.client_reference_id !== orgId || session.status !== "open" || !session.url) {
		throw new Error("Invalid sandbox checkout");
	}
	const url = new URL(session.url);
	if (url.protocol !== "https:" || url.host !== "checkout.stripe.com" || url.username || url.password) {
		throw new SandboxRequestError("Checkout must use https://checkout.stripe.com. The redirect was blocked.");
	}
	return url.href;
}

/**
 * Tests the configured meter with a single fixed USD 1.50 sample per subscription per UTC day.
 * @param id Verified sandbox customer.
 * @param subscriptionId Its verified active Pro subscription.
 * @returns Nothing after Stripe acknowledges the sample.
 */
export async function sandboxSample(id: string, subscriptionId: string): Promise<void> {
	const identifier = "pfp-sample-" + subscriptionId + "-" + new Date().toISOString().slice(0, 10);
	const value = "150";
	const result = await stripe("/billing/meter_events", {
		key: identifier,
		fields: {
			event_name: METER, identifier,
			"payload[stripe_customer_id]": customerId.parse(id), "payload[value]": value,
		},
	});
	z.object({
		livemode: z.literal(false), event_name: z.literal(METER), identifier: z.literal(identifier),
		payload: z.object({ stripe_customer_id: z.literal(id), value: z.literal(value) }),
	}).parse(result);
}
