import { expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@libsql/client";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { finishUsage, holdUsage, setUsageCap, usageSummary, type UsagePeriod } from "./usage-budget";

const now = 1800000000;
const period: UsagePeriod = { mode: "test", orgId: "org_demo", subscription: "sub_demo", start: now, end: now + 2592000 };

test("500 competing reservations across five organizations stay within each cap", async () => {
	const db = drizzle(createClient({ url: "file::memory:" }));
	try {
		const accounts = Array.from({ length: 5 }, (_, i) => ({ ...period, orgId: "org_" + i, subscription: "sub_" + i }));
		for (const account of accounts) await setUsageCap(db, account, 3000);
		let sends = 0;
		for (let batch = 0; batch < 10; batch++) {
			await Promise.all(Array.from({ length: 50 }, async (_, i) => {
				const account = accounts[i % accounts.length];
				const id = "demo_" + (50 * batch + i);
				if (await holdUsage(db, account, id, 150, now)) {
					await finishUsage(db, account, id, { billed: 150 }, async () => { sends++; }, now);
				}
			}));
		}
		expect(sends).toBe(100);
		for (const account of accounts) {
			expect(await usageSummary(db, account)).toMatchObject({ held: 0, reported: 3000, remaining: 0 });
		}
	} finally {
		db.$client.close();
	}
});

test("an isolated snapshot keeps reservations and prevents replay after recovery", async () => {
	const directory = mkdtempSync(join(tmpdir(), "pfp-restore-"));
	const snapshot = join(directory, "snapshot.db");
	try {
		const db = drizzle(createClient({ url: "file::memory:" }));
		try {
			await setUsageCap(db, period, 500);
			for (const id of ["complete", "reserved", "uncertain"]) await holdUsage(db, period, id, 150, now);
			await finishUsage(db, period, "complete", { billed: 150 }, async () => {}, now);
			await expect(finishUsage(db, period, "uncertain", { billed: 100 }, async () => { throw new Error("offline"); }, now)).rejects.toThrow();
			await db.run(sql`VACUUM INTO ${snapshot}`);
		} finally {
			db.$client.close();
		}
		const restored = drizzle(createClient({ url: "file:" + snapshot }));
		try {
			expect(await restored.all("PRAGMA integrity_check")).toEqual([{ integrity_check: "ok" }]);
			expect(await usageSummary(restored, period)).toMatchObject({ cap: 500, held: 250, reported: 150, remaining: 100 });
			expect(await holdUsage(restored, period, "complete", 50, now)).toBe(false);
			expect(await finishUsage(restored, period, "complete", { billed: 150 }, async () => { throw new Error("duplicate"); }, now)).toBe("reported");
			expect(await holdUsage(restored, period, "extra", 101, now)).toBe(false);
		} finally {
			restored.$client.close();
		}
	} finally {
		rmSync(directory, { recursive: true, force: true });
	}
});
