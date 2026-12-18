import { afterEach, beforeEach, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { finishUsage, holdUsage, reportUsage, setUsageCap, settleUsage, usageSummary, type UsagePeriod } from "./usage-budget";
import { estimateUsage, usagePrice, usdCents } from "./usage-price";

const now = 1800000000;
const period: UsagePeriod = { mode: "test", orgId: "org_private", subscription: "sub_private", start: now, end: now + 2592000 };
const database = () => drizzle(createClient({ url: "file::memory:" }));
let db: ReturnType<typeof database>;
beforeEach(() => { db = database(); });
afterEach(() => db.$client.close());

test("USD inputs, hourly estimates and markup keep exact decimal boundaries", () => {
	expect(usdCents("1,50")).toBe(150);
	expect(usdCents("0")).toBe(0);
	expect(usdCents("10.1")).toBe(1010);
	for (const invalid of ["", "1e2", "1.005", "-1", "2,000", "10000000", 1, null]) expect(usdCents(invalid)).toBeNull();
	expect(usagePrice(1)).toBe(2);
	expect(usagePrice(100)).toBe(150);
	expect(usagePrice(0)).toBe(0);
	expect(() => usagePrice(-1)).toThrow();
	expect(estimateUsage(2000, 30)).toBe(150);
	expect(estimateUsage(200, 1)).toBe(1);
	expect(estimateUsage(200, 1441)).toBeNull();
	expect(estimateUsage(0, 1)).toBeNull();
});

test("no default spend, simultaneous holds cannot overspend and duplicates cannot reserve again", async () => {
	expect(await holdUsage(db, period, "a", 1, now)).toBe(false);
	await setUsageCap(db, period, 300);
	const attempts = await Promise.all(Array.from({ length: 12 }, (_, i) => holdUsage(db, period, "job" + i, 150, now)));
	expect(attempts.filter(Boolean)).toHaveLength(2);
	expect(await usageSummary(db, period)).toMatchObject({ cap: 300, held: 300, reported: 0, remaining: 0 });
	await setUsageCap(db, period, 600);
	expect(await holdUsage(db, period, "job" + attempts.indexOf(true), 150, now)).toBe(false);
	expect(JSON.stringify(await db.all("SELECT * FROM pro_usage"))).not.toMatch(/org_private|sub_private|job/);
});

test("server faults release once and late or excessive settlements never increase usage", async () => {
	await setUsageCap(db, period, 300);
	expect(await holdUsage(db, period, "first", 300, now)).toBe(true);
	expect(await settleUsage(db, period, "first", 301)).toBe(false);
	expect(await settleUsage(db, period, "first", 0)).toBe(true);
	expect(await settleUsage(db, period, "first", 200)).toBe(false);
	expect(await holdUsage(db, period, "second", 300, now)).toBe(true);
	expect(await settleUsage(db, period, "second", 180)).toBe(true);
	expect(await settleUsage(db, period, "second", 0)).toBe(false);
	expect(await usageSummary(db, period)).toMatchObject({ remaining: 120, held: 180 });
	await setUsageCap(db, period, 0);
	expect(await usageSummary(db, period)).toMatchObject({ remaining: 0, held: 180 });
	expect(await holdUsage(db, period, "third", 1, now)).toBe(false);
});

test("renewal carries only the cap and isolates test mode, another organization and another subscription", async () => {
	await setUsageCap(db, period, 100);
	expect(await holdUsage(db, period, "a", 100, now - 1)).toBe(false);
	expect(await holdUsage(db, period, "a", 100, period.end)).toBe(false);
	expect(await holdUsage(db, period, "a", 100, now)).toBe(true);
	for (const p of [{ ...period, mode: "live" as const }, { ...period, orgId: "another" }]) {
		expect(await usageSummary(db, p)).toMatchObject({ cap: 0, held: 0 });
		expect(await settleUsage(db, p, "a", 0)).toBe(false);
	}
	expect(await settleUsage(db, { ...period, subscription: "sub_other" }, "a", 0)).toBe(false);
	const next = { ...period, start: period.end, end: period.end + 2592000 };
	expect(await usageSummary(db, next)).toMatchObject({ remaining: 100, held: 0 });
	expect(await holdUsage(db, next, "a", 100, next.start)).toBe(false);
	expect(await holdUsage(db, next, "b", 100, next.start)).toBe(true);
});

test("an ambiguous Stripe response keeps the hold and retries only the original amount and time", async () => {
	await setUsageCap(db, period, 150);
	await holdUsage(db, period, "sample", 150, now);
	await settleUsage(db, period, "sample", 149);
	const sent: number[][] = [];
	const send = async (...args: number[]) => { sent.push(args); if (sent.length === 1) throw new Error("offline"); };
	await expect(reportUsage(db, period, "sample", send, now)).rejects.toThrow("offline");
	expect(await usageSummary(db, period)).toMatchObject({ held: 149, remaining: 1 });
	expect(await reportUsage(db, period, "sample", send, now + 30)).toBe(true);
	expect(await reportUsage(db, period, "sample", send, now + 60)).toBe(true);
	expect(sent).toEqual([[149, now], [149, now]]);
	expect(await usageSummary(db, period)).toMatchObject({ reported: 149, held: 0, remaining: 1 });
	await holdUsage(db, period, "late", 1, now);
	await settleUsage(db, period, "late", 1);
	expect(await reportUsage(db, period, "late", send, now + 86400)).toBe(false);
	expect(sent).toHaveLength(2);
});

test("invalid amounts, ids and period boundaries fail closed", async () => {
	await expect(setUsageCap(db, period, -1)).rejects.toThrow();
	await expect(setUsageCap(db, { ...period, end: now }, 1)).rejects.toThrow();
	await expect(holdUsage(db, period, "", 1, now)).rejects.toThrow();
	expect(await holdUsage(db, period, "a", 1.5, now)).toBe(false);
	expect(await settleUsage(db, period, "a", -1)).toBe(false);
});

test("a completed event bills once and a simulated failure releases the full hold", async () => {
	await setUsageCap(db, period, 200);
	const sent: number[] = [];
	const send = async (cents: number) => { sent.push(cents); };
	expect(await finishUsage(db, period, "missing", { billed: 150 }, send, now)).toBe("blocked");
	await holdUsage(db, period, "fault", 200, now);
	expect(await finishUsage(db, period, "fault", { failed: true }, send, now)).toBe("released");
	expect(await finishUsage(db, period, "fault", { billed: 100 }, send, now)).toBe("review");
	await holdUsage(db, period, "completed", 200, now);
	for (let i = 0; i < 3; i++) expect(await finishUsage(db, period, "completed", { billed: 150 }, send, now)).toBe("reported");
	expect(await finishUsage(db, period, "completed", { failed: true }, send, now)).toBe("review");
	expect(sent).toEqual([150]);
	expect(await usageSummary(db, period)).toMatchObject({ reported: 150, remaining: 50 });
});
