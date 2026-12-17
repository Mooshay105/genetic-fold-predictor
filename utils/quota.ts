import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { LibSQLDatabase } from "drizzle-orm/libsql";

/** Fixed minute and UTC day limits for each operation and account scope. */
const limits = {
	request: { user: [60, 2000], org: [600, 20000] },
	job: { user: [10, 100], org: [60, 1000] },
	heartbeat: { user: [5, 100], org: [50, 1000] },
} as const;

export type QuotaKind = keyof typeof limits;

const initialized = new WeakMap<LibSQLDatabase, Promise<void>>();

async function initialize(db: LibSQLDatabase) {
	await db.run(sql`CREATE TABLE IF NOT EXISTS work_quota (
		bucket TEXT PRIMARY KEY, window_start INTEGER NOT NULL, used INTEGER NOT NULL
	)`);
}

/**
 * Reserves one request across all matching fixed windows in a single conditional write.
 * @param db Shared Turso database.
 * @param kind Action category.
 * @param userId Authenticated Clerk user.
 * @param orgId Active Clerk organization, if present.
 * @param now Unix time in milliseconds.
 * @returns False if any limit was reached, without incrementing any counter.
 */
export async function reserveQuota(db: LibSQLDatabase, kind: QuotaKind, userId: string, orgId?: string | null, now = Date.now()) {
	let ready = initialized.get(db);
	if (!ready) {
		ready = initialize(db).catch((error) => {
			initialized.delete(db);
			throw error;
		});
		initialized.set(db, ready);
	}
	await ready;
	const rows = [];
	for (const [scope, id] of [["user", userId], ["org", orgId]] as const) {
		if (!id) continue;
		const digest = createHash("sha256").update(id).digest("hex");
		for (const index of [0, 1] as const) {
			const period = index === 0 ? 60_000 : 86_400_000;
			const start = Math.floor(now / period) * period;
			const key = [kind, scope, digest, period].join(":");
			rows.push(sql`(${key}, ${start}, ${limits[kind][scope][index]})`);
		}
	}
	const result = await db.all(sql`
		WITH requested(bucket, start, cap) AS (VALUES ${sql.join(rows, sql`, `)})
		INSERT INTO work_quota (bucket, window_start, used)
		SELECT bucket, start, 1 FROM requested
		WHERE NOT EXISTS (
			SELECT 1 FROM requested r JOIN work_quota q ON q.bucket = r.bucket
			WHERE q.window_start > r.start OR (q.window_start = r.start AND q.used >= r.cap)
		)
		ON CONFLICT(bucket) DO UPDATE SET
			used = CASE WHEN window_start = excluded.window_start THEN used + 1 ELSE 1 END,
			window_start = excluded.window_start
		RETURNING used
	`);
	return result.length === rows.length;
}
