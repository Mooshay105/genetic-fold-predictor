import { expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { reserveQuota } from "./quota";

const start = Date.UTC(2026, 10, 12);

test("concurrent reservations enforce user limits across orgs without charging rejected requests", async () => {
	const db = drizzle(createClient({ url: "file::memory:" }));
	const results = await Promise.all(Array.from({ length: 30 }, () => reserveQuota(db, "job", "member", "lab", start)));
	expect(results.filter(Boolean)).toHaveLength(10);
	expect(await reserveQuota(db, "job", "member", "other", start)).toBe(false);
	expect(await db.all("SELECT used FROM work_quota")).toEqual(Array(4).fill({ used: 10 }));
	expect(await reserveQuota(db, "job", "other", "lab", start)).toBe(true);
	expect(await reserveQuota(db, "job", "member", null, start + 60_000)).toBe(true);
	expect(await reserveQuota(db, "job", "member", null, start)).toBe(false);
	db.$client.close();
});

test("org limits bind distinct users, reset at UTC midnight and leave other scopes available", async () => {
	const db = drizzle(createClient({ url: "file::memory:" }));
	for (let i = 0; i < 1000; i++) {
		const now = start + Math.floor(i / 60) * 60_000;
		expect(await reserveQuota(db, "job", "member" + (i % 10), "lab", now)).toBe(true);
		if (i === 59) expect(await reserveQuota(db, "job", "extra", "lab", now)).toBe(false);
	}
	const later = start + 3600_000;
	expect(await reserveQuota(db, "job", "extra", "lab", later)).toBe(false);
	expect(await reserveQuota(db, "job", "member0", "another", later)).toBe(false);
	expect(await reserveQuota(db, "job", "extra", "another", later)).toBe(true);
	expect(await reserveQuota(db, "request", "member0", "lab", later)).toBe(true);
	expect(await reserveQuota(db, "job", "member0", "lab", start + 86_400_000)).toBe(true);
	db.$client.close();
});
