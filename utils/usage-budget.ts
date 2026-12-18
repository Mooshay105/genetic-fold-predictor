import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";
import type { BillingMode } from "./stripe-billing";
import type { UsageSummary } from "./usage-price";

export type UsagePeriod = {
	mode: BillingMode;
	orgId: string;
	subscription: string;
	start: number;
	end: number;
};

const initialized = new WeakMap<LibSQLDatabase, Promise<void>>();

/** Creates the budget tables and index once per database connection. */
async function initialize(db: LibSQLDatabase) {
	await db.run(sql`CREATE TABLE IF NOT EXISTS pro_caps (
		account TEXT PRIMARY KEY, cents INTEGER NOT NULL CHECK(cents >= 0)
	)`);
	await db.run(sql`CREATE TABLE IF NOT EXISTS pro_usage (
		event TEXT PRIMARY KEY, account TEXT NOT NULL, period INTEGER NOT NULL,
		created INTEGER NOT NULL, maximum INTEGER NOT NULL, amount INTEGER NOT NULL,
		state TEXT NOT NULL CHECK(state IN ('held','pending','reported','released'))
	)`);
	await db.run(sql`CREATE INDEX IF NOT EXISTS pro_period ON pro_usage(account,period)`);
}

/** Validates the server-supplied Stripe period and derives a mode-specific organization key. */
async function accountKey(db: LibSQLDatabase, p: UsagePeriod) {
	if (!p.orgId.trim() || !p.subscription.trim() || !Number.isSafeInteger(p.start) ||
		!Number.isSafeInteger(p.end) || p.start <= 0 || p.end <= p.start ||
		!["test", "live"].includes(p.mode)) throw new Error("Invalid usage period");
	let ready = initialized.get(db);
	if (!ready) {
		ready = initialize(db).catch(error => {
			initialized.delete(db);
			throw error;
		});
		initialized.set(db, ready);
	}
	await ready;
	return createHash("sha256").update(JSON.stringify([p.mode, p.orgId])).digest("hex");
}

/** Binds an opaque server-issued event ID to one subscription without storing raw identifiers. */
function eventKey(p: UsagePeriod, id: string) {
	if (!/^[a-zA-Z0-9_-]{1,100}$/.test(id)) throw new Error("Invalid usage ID");
	return createHash("sha256").update(JSON.stringify([p.mode, p.subscription, id])).digest("hex");
}

/** Saves the recurring organization usage limit in USD cents, including zero to stop new holds. */
export async function setUsageCap(db: LibSQLDatabase, p: UsagePeriod, cents: number) {
	if (!Number.isSafeInteger(cents) || cents < 0 || cents > 999999999) throw new Error("Invalid cap");
	const key = await accountKey(db, p);
	await db.run(sql`INSERT INTO pro_caps(account,cents) VALUES(${key},${cents})
		ON CONFLICT(account) DO UPDATE SET cents=excluded.cents`);
}

/** Returns current usage and holds in cents. A missing cap authorizes no spending. */
export async function usageSummary(db: LibSQLDatabase, p: UsagePeriod): Promise<UsageSummary> {
	const key = await accountKey(db, p);
	const [row] = await db.all<{ cap: number; held: number; reported: number }>(sql`
		SELECT coalesce((SELECT cents FROM pro_caps WHERE account=${key}),0) AS cap,
		coalesce(sum(CASE WHEN state IN ('held','pending') THEN amount ELSE 0 END),0) AS held,
		coalesce(sum(CASE WHEN state='reported' THEN amount ELSE 0 END),0) AS reported
		FROM pro_usage WHERE account=${key} AND period=${p.start}`);
	return { ...row, end: p.end, remaining: Math.max(0, row.cap - row.held - row.reported) };
}

/** Atomically reserves the maximum marked-up charge for one server-issued event in the current period. */
export async function holdUsage(db: LibSQLDatabase, p: UsagePeriod, id: string, maximum: number, now = Math.floor(Date.now() / 1000)) {
	const key = await accountKey(db, p);
	const event = eventKey(p, id);
	if (!Number.isSafeInteger(now) || now < p.start || now >= p.end ||
		!Number.isSafeInteger(maximum) || maximum <= 0 || maximum > 999999999) return false;
	const rows = await db.all(sql`INSERT INTO pro_usage(event,account,period,created,maximum,amount,state)
		SELECT ${event},${key},${p.start},${now},${maximum},${maximum},'held'
		WHERE ${maximum} + (SELECT coalesce(sum(amount),0) FROM pro_usage
			WHERE account=${key} AND period=${p.start}) <= (SELECT cents FROM pro_caps WHERE account=${key})
		ON CONFLICT(event) DO NOTHING RETURNING event`);
	return rows.length === 1;
}

/** Releases a held charge on a trusted fault or freezes a successful amount before contacting Stripe. */
export async function settleUsage(db: LibSQLDatabase, p: UsagePeriod, id: string, cents: number) {
	const key = await accountKey(db, p);
	const event = eventKey(p, id);
	if (!Number.isSafeInteger(cents) || cents < 0) return false;
	const rows = await db.all(sql`UPDATE pro_usage SET amount=${cents},state=${cents ? "pending" : "released"}
		WHERE event=${event} AND account=${key} AND period=${p.start} AND state='held'
		AND maximum>=${cents} RETURNING event`);
	return rows.length === 1;
}

/**
 * Reports the stored amount and original timestamp with the same Stripe idempotency key on retries.
 * @param db Usage database.
 * @param p Server-verified subscription period.
 * @param id Stable event identifier.
 * @param send Trusted Stripe transport, which must reject unconfirmed writes.
 * @param now Unix seconds. Ambiguous events older than 23 hours require manual reconciliation.
 * @returns Whether the event was reported now or earlier.
 */
export async function reportUsage(db: LibSQLDatabase, p: UsagePeriod, id: string,
	send: (cents: number, created: number) => Promise<void>, now = Math.floor(Date.now() / 1000)) {
	const key = await accountKey(db, p);
	const event = eventKey(p, id);
	const match = sql`event=${event} AND account=${key} AND period=${p.start}`;
	const [row] = await db.all<{ state: string; amount: number; created: number }>(
		sql`SELECT state,amount,created FROM pro_usage WHERE ${match}`);
	if (row?.state === "reported") return true;
	if (row?.state !== "pending" || !Number.isSafeInteger(now) || now < row.created || now >= p.end ||
		now - row.created >= 23 * 3600) return false;
	await send(row.amount, row.created);
	await db.run(sql`UPDATE pro_usage SET state='reported' WHERE ${match} AND state='pending'`);
	return true;
}

/**
 * Settles a previously authorized hold after a trusted completion or server fault.
 * @param db Database holding the reservation.
 * @param period Verified organization and billing period.
 * @param id Original server-issued event identifier.
 * @param outcome Final amount including markup or a failure with no charge.
 * @param send Stripe transport bound to the same customer and event.
 * @param now Unix seconds for the retry deadline.
 * @returns A final, previously recorded, or unresolved outcome. Never credits an unconfirmed reversal.
 */
export async function finishUsage(db: LibSQLDatabase, period: UsagePeriod, id: string,
	outcome: { billed: number } | { failed: true }, send: (cents: number, created: number) => Promise<void>,
	now = Math.floor(Date.now() / 1000)) {
	const cents = "failed" in outcome ? 0 : outcome.billed;
	if (!Number.isSafeInteger(cents) || cents < 0) throw new Error("Invalid charge");
	await settleUsage(db, period, id, cents);
	const key = await accountKey(db, period);
	const [row] = await db.all<{ state: string; amount: number }>(sql`SELECT state,amount FROM pro_usage
		WHERE account=${key} AND period=${period.start} AND event=${eventKey(period, id)}`);
	if (!row) return "blocked";
	if (row.amount !== cents) return "review";
	if (row.state === "released") return "released";
	if (row.state === "reported") return "reported";
	return await reportUsage(db, period, id, send, now) ? "reported" : "review";
}
