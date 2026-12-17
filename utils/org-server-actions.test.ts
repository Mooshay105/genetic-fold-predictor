import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { afterEach, beforeEach, describe, expect, mock, spyOn, test } from "bun:test";
import * as screening from "./biosecurity";
import { ORG_SERVERS_KEY, StoredServer } from "./org-servers";
import { verifyTicket } from "./server-ticket";

type Session = { userId: string | null; orgId?: string | null; orgRole?: string | null };

let session: Session;
let metadata: Record<string, unknown>;
let writes: { orgId: string; privateMetadata: Record<string, unknown> }[];
let failing: boolean;
let storageDown = false;
const realConsoleError = console.error;

const db = drizzle(createClient({ url: "file::memory:" }));
mock.module("./quota-db", () => ({ quotaDatabase: () => {
	if (storageDown) throw new Error("database unavailable");
	return db;
} }));

mock.module("@clerk/nextjs/server", () => ({
	auth: async () => session,
	currentUser: async () => ({ fullName: "Ada Lovelace", username: null, primaryEmailAddress: null }),
	clerkClient: async () => ({
		organizations: {
			getOrganization: async ({ organizationId }: { organizationId: string }) => {
				if (failing) throw new Error("clerk down");
				return { id: organizationId, name: "Lab", privateMetadata: metadata };
			},
			updateOrganizationMetadata: async (orgId: string, params: { privateMetadata: Record<string, unknown> }) => {
				writes.push({ orgId, privateMetadata: params.privateMetadata });
				metadata = { ...metadata, ...params.privateMetadata };
				return { id: orgId, name: "Lab", privateMetadata: metadata };
			},
		},
	}),
}));

const { authorizeJob, addOrgServer, getServerTicket, listOrgServers, removeOrgServer } = await import("./org-server-actions");

const TOKEN = "server-admin-token-0123456789";
const stored: StoredServer = {
	id: "s1",
	name: "Lab iMac",
	url: "https://imac.example.ts.net",
	token: TOKEN,
	addedAt: "2026-12-01T00:00:00.000Z",
	addedBy: "Grace",
};

beforeEach(() => {
	session = { userId: "user_1", orgId: "org_1", orgRole: "org:member" };
	metadata = { other: true, [ORG_SERVERS_KEY]: [stored] };
	writes = [];
	failing = false;
	console.error = () => {};
});

afterEach(() => {
	mock.restore();
	console.error = realConsoleError;
});

test("lists the organization's servers without their tokens", async () => {
	const result = await listOrgServers();
	expect(result).toEqual({
		ok: true,
		value: {
			signedIn: true,
			orgId: "org_1",
			isAdmin: false,
			servers: [{ id: "s1", name: "Lab iMac", url: stored.url, addedAt: stored.addedAt, addedBy: "Grace" }],
		},
	});
	expect(JSON.stringify(result)).not.toContain(TOKEN);
});

test("rejects guests and lists nothing for signed-in users without an organization", async () => {
	session = { userId: null };
	expect(await listOrgServers()).toMatchObject({ ok: false, status: 401 });
	session = { userId: "user_1", orgId: null };
	expect(await listOrgServers()).toEqual({ ok: true, value: { signedIn: true, orgId: null, isAdmin: false, servers: [] } });
});

test("signs member and admin tickets with the server's token", async () => {
	const member = await getServerTicket("s1");
	if (!member.ok) throw new Error(member.message);
	expect(member.value.connection.url).toBe(stored.url);
	expect(member.value.admin).toBe(false);
	expect(verifyTicket(TOKEN, member.value.connection.token)).toMatchObject({ sub: "user_1", name: "Ada Lovelace", org: "org_1", role: "user" });
	expect(member.value.expiresAt).toBeGreaterThan(Date.now());
	expect(member.value.expiresAt).toBeLessThanOrEqual(Date.now() + 300_000);
	expect(verifyTicket(TOKEN, member.value.connection.token, member.value.expiresAt)).toBeNull();

	session.orgRole = "org:admin";
	const admin = await getServerTicket("s1");
	if (!admin.ok) throw new Error(admin.message);
	expect(verifyTicket(TOKEN, admin.value.connection.token)?.role).toBe("admin");
	expect(admin.value.expiresAt).toBeLessThanOrEqual(Date.now() + 300_000);
});

test("refuses tickets without a session, organization or matching server", async () => {
	expect((await getServerTicket("nope")).ok).toBe(false);
	session = { userId: "user_1", orgId: null };
	expect((await getServerTicket("s1")).ok).toBe(false);
	session = { userId: null };
	expect((await getServerTicket("s1")).ok).toBe(false);
	session = { userId: "user_1", orgId: "org_1" };
	failing = true;
	expect(await getServerTicket("s1")).toEqual({ ok: false, message: "Could not reach the account service. Try again in a moment." });
});

test("only admins add and remove servers, keeping other metadata", async () => {
	expect((await addOrgServer("New", "https://new.example.ts.net/#token=abcdefghijklmnop")).ok).toBe(false);
	expect((await removeOrgServer("s1")).ok).toBe(false);
	expect(writes).toEqual([]);

	session.orgRole = "org:admin";
	const added = await addOrgServer(" New ", "https://new.example.ts.net/#token=abcdefghijklmnop");
	if (!added.ok) throw new Error(added.message);
	expect(added.value.map((server) => server.name)).toEqual(["Lab iMac", "New"]);
	expect(added.value[1].addedBy).toBe("Ada Lovelace");
	expect(JSON.stringify(added.value)).not.toContain("abcdefghijklmnop");
	expect(metadata.other).toBe(true);
	expect(Object.keys(writes[0].privateMetadata)).toEqual([ORG_SERVERS_KEY]);

	const replaced = await addOrgServer("iMac again", `${stored.url}/#token=fresh-token-0123456789`);
	if (!replaced.ok) throw new Error(replaced.message);
	expect(replaced.value.map((server) => server.name)).toEqual(["New", "iMac again"]);

	const removed = await removeOrgServer(replaced.value[0].id);
	expect(removed.ok && removed.value.map((server) => server.name)).toEqual(["iMac again"]);
});

test("checks the name, link and server limit before saving", async () => {
	session.orgRole = "org:admin";
	expect(await addOrgServer(" ", "https://x.example/#token=abc")).toMatchObject({ ok: false });
	expect(await addOrgServer("x", "not a link")).toEqual({ ok: false, message: "That is not a valid link." });
	metadata = {
		[ORG_SERVERS_KEY]: Array.from({ length: 20 }, (_, i) => ({ ...stored, id: `s${i}`, url: `https://s${i}.example` })),
	};
	expect(await addOrgServer("one more", "https://more.example/#token=abcdefghijklmnop")).toEqual({
		ok: false,
		message: "An organization can have at most 20 fold servers.",
	});
	expect(writes).toEqual([]);
});

test("refuses all site job permits without screening while retaining read access", async () => {
	for (const role of ["org:member", "org:admin"]) {
		session.orgRole = role;
		for (const job of [authorizeJob(), authorizeJob("s1"), authorizeJob("s1", crypto.randomUUID())]) {
			expect(await job).toEqual({ ok: false, status: 503, message: screening.SCREENING_PAUSED });
		}
		expect((await getServerTicket("s1")).ok).toBe(true);
	}
});

test("authorizes personal and organization attempts without exposing server credentials", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	expect(await authorizeJob()).toEqual({ ok: true, value: null });
	const instance = crypto.randomUUID();
	const result = await authorizeJob("s1", instance);
	if (!result.ok || !result.value) throw new Error("missing job permit");
	const claims = verifyTicket(TOKEN, result.value.token);
	expect(claims).toMatchObject({ sub: "user_1", org: "org_1", permit: { instance } });
	expect(claims!.exp * 1000).toBeLessThanOrEqual(Date.now() + 60_000);
	expect((await authorizeJob("s1", "invalid")).ok).toBe(false);
	expect((await authorizeJob("missing", instance)).ok).toBe(false);
});

test("guests cannot use actions or API routes", async () => {
	session = { userId: null };
	const { GET } = await import("../app/api/version/route");
	const { POST } = await import("../app/api/heartbeat/route");
	const { runProteinMpnn, runRfdiffusion, runRfd4Proteina } = await import("./design-actions");
	const req = new Request("https://example.test");
	expect((await GET(req)).status).toBe(401);
	expect((await POST(req)).status).toBe(401);
	for (const result of await Promise.all([
		authorizeJob(), listOrgServers(), addOrgServer("", ""), removeOrgServer("s1"), getServerTicket("s1"),
		runProteinMpnn({ inputPdb: "" }), runRfdiffusion({ contigs: "" }), runRfd4Proteina({ task: "generation", inputCif: "" }),
	])) expect(result).toMatchObject({ ok: false, status: 401 });
});

test("kill switch blocks work but Turso outages only block metered operations", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	const old = process.env.WORK_KILL_SWITCH;
	try {
		process.env.WORK_KILL_SWITCH = "on";
		expect(await authorizeJob()).toMatchObject({ ok: false, status: 503, message: "Work is temporarily unavailable." });
		delete process.env.WORK_KILL_SWITCH;
		storageDown = true;
		expect((await getServerTicket("s1")).ok).toBe(true);
		expect((await authorizeJob("s1", crypto.randomUUID())).ok).toBe(true);
		expect(await authorizeJob()).toEqual({ ok: true, value: null });
		expect((await listOrgServers()).ok).toBe(true);
		const { POST } = await import("../app/api/heartbeat/route");
		expect((await POST(new Request("https://example.test", { method: "POST" }))).status).toBe(503);
	} finally {
		storageDown = false;
		if (old === undefined) delete process.env.WORK_KILL_SWITCH;
		else process.env.WORK_KILL_SWITCH = old;
	}
});

test("heartbeat caps declared and streamed lengths and rate limits before parsing", async () => {
	session = { userId: "heartbeat" };
	const { POST } = await import("../app/api/heartbeat/route");
	const send = (body: string | ReadableStream, headers = {}) => POST(new Request("https://example.test", {
		method: "POST", body, headers,
	}));
	expect((await send("{}", { "content-length": "5000" })).status).toBe(413);
	expect((await send(new ReadableStream({
		start(controller) {
			controller.enqueue(new Uint8Array(2048));
			controller.enqueue(new Uint8Array(1));
			controller.close();
		},
	}))).status).toBe(413);
	for (let i = 0; i < 3; i++) expect((await send("{}")).status).toBe(400);
	expect((await send("{}")).status).toBe(429);
});

test("AlphaFold 3 explains how an eligible organization can confirm non-commercial use", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	session.userId = "licence-guidance";
	const result = await authorizeJob("s1", crypto.randomUUID(), "alphafold3");
	if (result.ok) throw new Error("unexpected approval");
	expect(result.message).toContain("organization admin");
	expect(result.message).toContain('"commercial": false');
	expect(result.message).toContain("private metadata in Clerk");
});

test("only explicitly non-commercial organizations receive AlphaFold 3 permits", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	session.userId = "licence-check";
	const instance = crypto.randomUUID();
	for (const value of [undefined, "false", true]) {
		metadata.commercial = value;
		expect(await authorizeJob("s1", instance, "alphafold3")).toMatchObject({ ok: false, message: expect.stringContaining("non-commercial") });
	}
	expect((await authorizeJob("s1", instance, "boltz2")).ok).toBe(true);
	metadata.commercial = false;
	expect((await authorizeJob(undefined, instance, "alphafold3")).ok).toBe(false);
	expect((await authorizeJob("s1", undefined, "alphafold3")).ok).toBe(false);
	const result = await authorizeJob("s1", instance, "alphafold3");
	if (!result.ok || !result.value) throw new Error("missing approval");
	expect(verifyTicket(TOKEN, result.value.token)).toMatchObject({ commercial: false, permit: { model: "alphafold3", instance } });
	metadata.commercial = true;
	expect((await authorizeJob("s1", instance, "alphafold3")).ok).toBe(false);
});

test("hosted allowances use only the current organization and fail closed", async () => {
	spyOn(screening, "siteScreeningAvailable").mockReturnValue(true);
	const { currentHostedPlan, reserveEnterpriseSlot } = await import("./hosted-plan");
	const permit = { orgId: "org_1", permitId: "one" };
	const reserve = mock(async () => true);
	session = { userId: null };
	expect((await currentHostedPlan()).plan).toBe("signed-out");
	session = { userId: "member" };
	expect((await currentHostedPlan()).plan).toBe("select-org");
	session.orgId = permit.orgId;
	Object.assign(session, { has: ({ plan }: { plan: string }) => plan === "user:pro" });
	expect(await reserveEnterpriseSlot(permit, reserve)).toMatchObject({ ok: false, message: expect.stringContaining("Choose a plan") });
	expect((await authorizeJob("s1", crypto.randomUUID())).ok).toBe(true);
	Object.assign(session, { has: ({ plan }: { plan: string }) => plan === "org:pro" });
	expect((await currentHostedPlan()).plan).toBe("none");
	const active = mock(async (orgId: string) => ({ orgId, active: true }));
	expect(await currentHostedPlan(active)).toEqual({ plan: "pro", orgId: "org_1" });
	expect(active).toHaveBeenCalledWith("org_1");
	expect((await currentHostedPlan(async () => ({ orgId: "another", active: true }))).plan).toBe("unavailable");
	expect((await currentHostedPlan(async (orgId) => ({ orgId, active: false }))).plan).toBe("none");
	expect((await currentHostedPlan(async () => { throw new Error("billing down"); })).plan).toBe("unavailable");
	expect(await reserveEnterpriseSlot(permit, reserve, active)).toMatchObject({ ok: false, message: expect.stringContaining("Metered Pro") });
	expect(reserve).not.toHaveBeenCalled();
	metadata.hostedPlan = "enterprise";
	for (const value of [undefined, "5", 0, -1, 1.5, Infinity]) {
		metadata.hostedWeeklyLimit = value;
		expect((await currentHostedPlan()).plan).toBe("unavailable");
	}
	metadata.hostedWeeklyLimit = 72;
	expect(await reserveEnterpriseSlot({ ...permit, orgId: "another" }, reserve)).toMatchObject({ ok: false });
	expect(reserve).not.toHaveBeenCalled();
	expect(await currentHostedPlan()).toEqual({ plan: "enterprise", orgId: "org_1", limit: 72 });
	expect(await reserveEnterpriseSlot(permit, reserve)).toEqual({ ok: true });
	expect(reserve).toHaveBeenCalledWith(permit, 72);
	expect(await reserveEnterpriseSlot(permit, async () => false)).toMatchObject({ ok: false });
	expect(await reserveEnterpriseSlot(permit, async () => { throw new Error("private"); })).toEqual({
		ok: false, message: "We can’t check usage right now. Please try again later or contact support.",
	});
	failing = true;
	expect((await currentHostedPlan()).plan).toBe("unavailable");
});

test("settings preview exposes only the active plan and never returns private metadata", async () => {
	const original = process.env.HOSTED_PLAN_PREVIEW;
	try {
		delete process.env.HOSTED_PLAN_PREVIEW;
		metadata.hostedPlan = "enterprise";
		metadata.hostedWeeklyLimit = 42;
		const ordinary = await listOrgServers();
		expect(ordinary.ok && ordinary.value.hostedPlan).toBeUndefined();
		process.env.HOSTED_PLAN_PREVIEW = "1";
		const preview = await listOrgServers();
		expect(preview.ok && preview.value.hostedPlan).toEqual({ plan: "enterprise", orgId: "org_1", limit: 42 });
		expect(JSON.stringify(preview)).not.toContain(TOKEN);
	} finally {
		if (original === undefined) delete process.env.HOSTED_PLAN_PREVIEW;
		else process.env.HOSTED_PLAN_PREVIEW = original;
	}
});

const { startSandboxCheckout, sandboxStatus, sendSandboxSample } = await import("./sandbox-actions");
const { sandboxEnabled } = await import("./stripe-sandbox");

describe("local Stripe sandbox", () => {
	const org = "org_1";
	const customer = { id: "cus_test1", livemode: false, metadata: { pfp_clerk_org: org } };
	const checkout = {
		id: "cs_test_checkout1", customer: customer.id, client_reference_id: org, livemode: false,
		mode: "subscription", status: "open", url: "https://checkout.stripe.com/c/pay/cs_test_checkout1#test",
	};
	const pro = "price_1UnccPLjqpwoUGt3m8DRZP2J";
	const usage = "price_1UnchWLjqpwoUGt3M9b543UY";
	const item = (id: string, unit_amount: number, usage_type: string) => ({
		price: { id, unit_amount, livemode: false, currency: "usd", recurring: { interval: "month", interval_count: 1, usage_type } },
	});
	const licensed = { ...item(pro, 1000, "licensed"), quantity: 1 };
	const metered = item(usage, 1, "metered");
	const sub = {
		id: "sub_test1", customer: customer.id, livemode: false, metadata: customer.metadata, status: "active",
		items: { has_more: false, data: [metered, licensed] },
	};
	const empty = { has_more: false, data: [] };
	const subscriptions = { has_more: false, data: [sub] };
	const config = {
		STRIPE_SANDBOX_ENABLED: "1",
		STRIPE_SANDBOX_SECRET_KEY: "rk_test_fixture",
		NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_test_fixture",
		STRIPE_SANDBOX_ORIGIN: "http://localhost:3000",
		NODE_ENV: "test",
		VERCEL: "",
	};
	const previous = new Map(Object.keys(config).map((key) => [key, process.env[key]]));
	const realFetch = globalThis.fetch;
	const calls: { url: string; headers: Headers; form: URLSearchParams; method: string }[] = [];
	const replies: (Response | object)[] = [];

	beforeEach(() => {
		Object.assign(process.env, config);
		session.orgRole = "org:admin";
		calls.length = replies.length = 0;
		globalThis.fetch = (async (input: string, init: RequestInit) => {
			const headers = new Headers(init.headers);
			const form = new URLSearchParams(init.body as URLSearchParams);
			calls.push({ url: String(input), headers, form, method: init.method! });
			if (init.redirect !== "error" || init.cache !== "no-store" || !init.signal || !String(input).startsWith("https://api.stripe.com/v1/")) {
				throw new Error("Unexpected transport");
			}
			const reply = replies.shift();
			if (!reply) throw new Error("Unexpected request");
			return reply instanceof Response ? reply : Response.json(reply);
		}) as typeof fetch;
	});

	afterEach(() => {
		globalThis.fetch = realFetch;
		for (const [key, value] of previous) {
			if (value === undefined) delete process.env[key];
			else process.env[key] = value;
		}
	});

	test("disabled by default, in production, on Vercel and for live credentials", async () => {
		expect(sandboxEnabled({})).toBe(false);
		expect(sandboxEnabled(config)).toBe(true);
		for (const patch of [
			{ NODE_ENV: "production" }, { VERCEL: "1" }, { STRIPE_SANDBOX_ENABLED: "0" },
			{ NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "pk_live_fixture" }, { STRIPE_SANDBOX_SECRET_KEY: "sk_live_fixture" },
			{ STRIPE_SANDBOX_SECRET_KEY: "" },
		]) {
			Object.assign(process.env, config, patch);
			expect((await startSandboxCheckout(org)).ok).toBe(false);
			expect((await sandboxStatus(org)).ok).toBe(false);
			expect((await sendSandboxSample(org)).ok).toBe(false);
		}
		expect(calls).toHaveLength(0);
		expect(writes).toHaveLength(0);
	});

	test("checks organization, role, sign-in and Enterprise status on every action", async () => {
		expect(await listOrgServers()).toMatchObject({ ok: true, value: { sandboxBilling: true } });
		for (const candidate of [
			{ userId: null }, { userId: "user", orgId: org, orgRole: "org:member" },
			{ userId: "user", orgId: "another", orgRole: "org:admin" },
			{ userId: "user", orgId: org, orgRole: "org:admin" },
		]) {
			session = candidate;
			if (candidate.orgId === org && candidate.orgRole === "org:admin") metadata.hostedPlan = "enterprise";
			expect((await startSandboxCheckout(org)).ok).toBe(false);
			expect((await sandboxStatus(org)).ok).toBe(false);
			expect((await sendSandboxSample(org)).ok).toBe(false);
		}
		expect(calls).toHaveLength(0);
		expect(writes).toHaveLength(0);
	});

	test("reads never create customers and checkout binds both prices to a separate test customer", async () => {
		expect(await sandboxStatus(org)).toEqual({ ok: true, name: "Lab", active: false });
		expect((await sendSandboxSample(org)).ok).toBe(false);
		expect(calls).toHaveLength(0);
		replies.push(customer, empty, empty, checkout);
		expect(await startSandboxCheckout(org)).toEqual({ ok: true, url: checkout.url });
		expect(writes).toEqual([{ orgId: org, privateMetadata: { pfpStripeSandboxCustomerId: customer.id } }]);
		expect(calls.map((call) => [call.method, call.url.slice("https://api.stripe.com/v1".length)])).toEqual([
			["POST", "/customers"], ["GET", "/checkout/sessions?customer=cus_test1&limit=1"],
			["GET", "/subscriptions?customer=cus_test1&limit=2"], ["POST", "/checkout/sessions"],
		]);
		expect(Object.fromEntries(calls[0].form)).toEqual({ "metadata[pfp_clerk_org]": org });
		expect(Object.fromEntries(calls[3].form)).toEqual({
			customer: customer.id, client_reference_id: org, mode: "subscription",
			"subscription_data[metadata][pfp_clerk_org]": org,
			"adaptive_pricing[enabled]": "false",
			"line_items[0][price]": pro, "line_items[0][quantity]": "1", "line_items[1][price]": usage,
			success_url: "http://localhost:3000/app/billing", cancel_url: "http://localhost:3000/app/billing",
		});
		expect(calls[0].headers.get("Idempotency-Key")).toBeTruthy();
		expect(calls[3].headers.get("Idempotency-Key")).toBeTruthy();
		expect(JSON.stringify(await listOrgServers())).not.toContain(customer.id);
		replies.push(customer, { data: [checkout] }, empty);
		expect(await startSandboxCheckout(org)).toEqual({ ok: true, url: checkout.url });
		expect(calls.filter((call) => call.method === "POST")).toHaveLength(2);
	});

	test("uses the hosted URL from the verified session without reconstructing its path", async () => {
		const url = "https://checkout.stripe.com/pay/opaque?test=1#fragment";
		const session = { ...checkout, url };
		replies.push(customer, empty, empty, session, customer, { data: [session] }, empty);
		expect(await startSandboxCheckout(org)).toEqual({ ok: true, url });
		expect(await startSandboxCheckout(org)).toEqual({ ok: true, url });
		expect(calls.filter((call) => call.method === "POST")).toHaveLength(2);
	});

	test("requires direct HTTPS on Stripe Checkout without credentials or a custom port", async () => {
		metadata.pfpStripeSandboxCustomerId = customer.id;
		for (const url of [
			"http://checkout.stripe.com/pay", "https://checkout.stripe.com:8443/pay",
			"https://user:pass@checkout.stripe.com/pay", "https://checkout.stripe.com@other.example/pay",
			"blob:https://checkout.stripe.com/pay", "https://other.stripe.com/pay",
		]) {
			replies.push(customer, { data: [{ ...checkout, url }] }, empty);
			expect(await startSandboxCheckout(org)).toEqual({
				ok: false, message: "Checkout must use https://checkout.stripe.com. The redirect was blocked.",
			});
		}
		expect(calls.every((call) => call.method === "GET")).toBe(true);
	});

	test("rejects cross-organization and live data, unsafe URLs and network failures", async () => {
		metadata.pfpStripeSandboxCustomerId = customer.id;
		for (const reply of [
			{ ...customer, metadata: { pfp_clerk_org: "another" } }, { ...customer, livemode: true },
			{ ...customer, id: "cus_other" },
		]) {
			replies.push(reply);
			expect(await sandboxStatus(org)).toEqual({ ok: false, message: "Could not verify sandbox billing while verifying the Stripe customer. Check the test account and try again." });
		}
		for (const patch of [
			{ url: "https://checkout.stripe.com.example.org/c/pay/cs_test_checkout1" }, { livemode: true },
			{ customer: "cus_another" }, { client_reference_id: "another" }, { id: "cs_live_wrong" },
		]) {
			replies.push(customer, empty, empty, { ...checkout, ...patch });
			expect((await startSandboxCheckout(org)).ok).toBe(false);
		}
		process.env.STRIPE_SANDBOX_ORIGIN = "https://example.org";
		replies.push(customer);
		expect((await startSandboxCheckout(org)).ok).toBe(false);
		expect((await sandboxStatus(org)).ok).toBe(false);
	});

	test("identifies key, permission and connection failures without leaking Stripe details", async () => {
		replies.push(new Response("private diagnostic", { status: 401 }));
		expect(await startSandboxCheckout(org)).toEqual({
			ok: false, message: "Stripe returned 401 while creating the customer. Check that the sandbox key is valid.",
		});
		expect(writes).toHaveLength(0);
		replies.push(customer, Response.json({ error: { message: "private diagnostic", param: "private field" } }, { status: 403 }));
		expect(await startSandboxCheckout(org)).toEqual({
			ok: false, message: "Stripe returned 403 while checking existing checkouts. Check the restricted key’s permissions in Stripe.",
		});
		expect(await sandboxStatus(org)).toEqual({
			ok: false, message: "Could not reach Stripe while checking the customer. Try again shortly.",
		});
		expect(writes).toHaveLength(1);
	});

	test("only shows known fields on checkout errors and reuses the key on retry", async () => {
		for (const [param, hint] of [
			["line_items[1][price]", "Check line_items[1][price]."],
			["private field", "See the failed request in Stripe Workbench."],
		]) {
			replies.push(customer, empty, empty, Response.json({ error: { param, message: "private diagnostic" } }, { status: 400 }));
			expect(await startSandboxCheckout(org)).toEqual({
				ok: false, message: "Stripe returned 400 while creating Checkout. " + hint,
			});
		}
		expect(calls[3].headers.get("Idempotency-Key")).toBe(calls[7].headers.get("Idempotency-Key"));
		expect(writes).toHaveLength(1);
	});

	test("never trusts a redirect, ambiguous subscriptions or an incorrect price pair", async () => {
		metadata.pfpStripeSandboxCustomerId = customer.id;
		for (const patch of [
			{ status: "past_due" }, { livemode: true }, { metadata: {} }, { customer: "cus_other" },
			{ items: { has_more: false, data: [licensed] } },
			{ items: { has_more: false, data: [licensed, item(usage, 2, "metered")] } },
			{ items: { has_more: false, data: [licensed, item("price_other", 1, "metered")] } },
		]) {
			replies.push(customer, { has_more: false, data: [{ ...sub, ...patch }] });
			expect((await sendSandboxSample(org)).ok).toBe(false);
		}
		replies.push(customer, { has_more: false, data: [sub, sub] });
		expect((await sandboxStatus(org)).ok).toBe(false);
		replies.push(customer, empty, subscriptions);
		expect((await startSandboxCheckout(org)).ok).toBe(false);
		expect(calls.every((call) => call.method === "GET")).toBe(true);
	});

	test("active sandbox subscriptions accept only the fixed sample with a stable daily identifier", async () => {
		metadata.pfpStripeSandboxCustomerId = customer.id;
		replies.push(customer, subscriptions);
		expect(await sandboxStatus(org)).toEqual({ ok: true, name: "Lab", active: true });
		const identifier = "pfp-sample-sub_test1-" + new Date().toISOString().slice(0, 10);
		const event = { identifier, event_name: "pfp_prediction_cents", livemode: false, payload: { stripe_customer_id: customer.id, value: "150" } };
		for (const reply of [event, event, { ...event, livemode: true }]) {
			replies.push(customer, subscriptions, reply);
			expect((await sendSandboxSample(org)).ok).toBe(!reply.livemode);
			const last = calls.at(-1)!;
			expect(last.url).toBe("https://api.stripe.com/v1/billing/meter_events");
			expect(last.headers.get("Idempotency-Key")).toBe(identifier);
			expect(Object.fromEntries(last.form)).toEqual({
				identifier, event_name: "pfp_prediction_cents", "payload[stripe_customer_id]": customer.id, "payload[value]": "150",
			});
		}
		const { currentHostedPlan } = await import("./hosted-plan");
		expect((await currentHostedPlan()).plan).toBe("none");
	});
});
