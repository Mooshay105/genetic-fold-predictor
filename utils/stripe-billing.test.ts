import { afterEach, expect, test } from "bun:test";
import { billingConfig, recordUsage, stripeSubscription } from "./stripe-billing";

const realFetch = globalThis.fetch;
const config = billingConfig({
	STRIPE_SECRET_KEY: "rk_test_fixture", STRIPE_PRO_PRICE_ID: "price_pro1", STRIPE_USAGE_PRICE_ID: "price_usage1",
	STRIPE_RETURN_ORIGIN: "http://localhost:3000",
})!;

afterEach(() => {
	globalThis.fetch = realFetch;
});

test("recordUsage refuses bad amounts and identifiers before calling Stripe", async () => {
	let called = false;
	globalThis.fetch = (async () => { called = true; return Response.json({}); }) as unknown as typeof fetch;
	for (const [cents, identifier] of [[0, "job-1"], [1.5, "job-1"], [-5, "job-1"], [10, ""], [10, "has space"], [10, "x".repeat(101)]] as const) {
		await expect(recordUsage(config, "cus_1", cents, identifier, 1700000000)).rejects.toThrow("Invalid usage");
	}
	expect(called).toBe(false);
});

test("stripeSubscription treats trials as active and other states as inactive", async () => {
	const price = (id: string, unit_amount: number, usage_type: string) => ({
		id, unit_amount, livemode: false, currency: "usd", recurring: { interval: "month", interval_count: 1, usage_type },
	});
	for (const [status, active] of [["trialing", true], ["active", true], ["unpaid", false], ["incomplete", false]] as const) {
		globalThis.fetch = (async () => Response.json({
			has_more: false,
			data: [{
				id: "sub_1", customer: "cus_1", livemode: false, status, metadata: { pfp_clerk_org: "org_1" },
				items: { has_more: false, data: [{ price: price("price_pro1", 1000, "licensed"), quantity: 1 }, { price: price("price_usage1", 1, "metered") }] },
			}],
		})) as unknown as typeof fetch;
		expect(await stripeSubscription(config, "org_1", "cus_1")).toEqual({ id: "sub_1", status, active });
	}
});
