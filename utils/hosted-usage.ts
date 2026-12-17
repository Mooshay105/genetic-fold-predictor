import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

const WEEK = 7 * 24 * 60 * 60 * 1000;
const PERMIT_LIFETIME = 60_000;
const initialized = new WeakMap<LibSQLDatabase, Promise<void>>();

type Permit = { orgId: string; permitId: string };

async function initialize(db: LibSQLDatabase) {
	await db.run(sql`CREATE TABLE IF NOT EXISTS hosted_usage (
		permit TEXT PRIMARY KEY, org TEXT NOT NULL, reserved_at INTEGER NOT NULL,
		admitted_at INTEGER, failed INTEGER NOT NULL DEFAULT 0
	)`);
	await db.run(sql`CREATE INDEX IF NOT EXISTS hosted_usage_window ON hosted_usage(org, reserved_at) WHERE failed = 0`);
}

async function keys(db: LibSQLDatabase, permit: Permit) {
	if (!permit.orgId.trim() || !permit.permitId.trim()) throw new Error("Missing hosted permit identity.");
	let ready = initialized.get(db);
	if (!ready) {
		ready = initialize(db).catch((error) => {
			initialized.delete(db);
			throw error;
		});
		initialized.set(db, ready);
	}
	await ready;
	return {
		org: createHash("sha256").update(permit.orgId).digest("hex"),
		id: createHash("sha256").update(permit.permitId).digest("hex"),
	};
}

/**
 * Holds one organization slot until a trusted server confirms admission.
 * @param db Shared quota database.
 * @param permit Server-issued permit identity and active organization.
 * @param limit Verified organization allowance.
 * @param now Trusted reservation time in Unix milliseconds.
 * @returns True only for a newly reserved slot.
 */
export async function reserveHosted(db: LibSQLDatabase, permit: Permit, limit: number, now = Date.now()) {
	if (!Number.isSafeInteger(limit) || limit <= 0) return false;
	const { org, id } = await keys(db, permit);
	const rows = await db.all(sql`
		INSERT INTO hosted_usage(permit, org, reserved_at)
		SELECT ${id}, ${org}, ${now}
		WHERE (SELECT count(*) FROM hosted_usage
			WHERE org = ${org} AND failed = 0 AND reserved_at > ${now - WEEK - PERMIT_LIFETIME}
			AND (admitted_at > ${now - WEEK} OR (admitted_at IS NULL AND reserved_at > ${now - PERMIT_LIFETIME}))
		) < ${limit}
		ON CONFLICT(permit) DO NOTHING RETURNING permit
	`);
	return rows.length === 1;
}

/**
 * Applies a trusted admission or server fault exactly once for its organization.
 * @param db Shared quota database.
 * @param permit Server-issued permit identity and organization.
 * @param event Verified server event, never a browser assertion.
 * @param now Trusted event processing time in Unix milliseconds.
 * @returns True if the event changed a row. Stale or repeated admissions must not start work.
 */
export async function reconcileHosted(db: LibSQLDatabase, permit: Permit, event: "admitted" | "server-fault", now = Date.now()) {
	const { org, id } = await keys(db, permit);
	const match = sql`permit = ${id} AND org = ${org} AND failed = 0`;
	if (event === "server-fault") {
		return (await db.all(sql`UPDATE hosted_usage SET failed = 1 WHERE ${match} RETURNING permit`)).length === 1;
	}
	if (event !== "admitted") return false;
	const rows = await db.all(sql`
		UPDATE hosted_usage SET admitted_at = ${now}
		WHERE ${match} AND admitted_at IS NULL AND reserved_at <= ${now}
		AND reserved_at > ${now - PERMIT_LIFETIME} RETURNING permit
	`);
	return rows.length === 1;
}
