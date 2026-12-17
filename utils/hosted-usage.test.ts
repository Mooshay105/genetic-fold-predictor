import { beforeEach, afterEach, expect, test } from "bun:test";
import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import { reconcileHosted, reserveHosted } from "./hosted-usage";

const start = Date.UTC(2026, 0, 1);
const week = 7 * 86_400_000;
const permit = (id: number, orgId = "lab") => ({ orgId, permitId: "permit-" + id });
const database = () => drizzle(createClient({ url: "file::memory:" }));
let db: ReturnType<typeof database>;
beforeEach(() => { db = database(); });
afterEach(() => {
	db.$client.close();
});

test("only twenty concurrent Pro reservations succeed and admission starts the rolling week", async () => {
	const results = await Promise.all(Array.from({ length: 30 }, (_, i) => reserveHosted(db, permit(i), 20, start)));
	expect(results.filter(Boolean)).toHaveLength(20);
	for (const [index, accepted] of results.entries()) {
		if (accepted) expect(await reconcileHosted(db, permit(index), "admitted", start + 100)).toBe(true);
	}
	expect(await reserveHosted(db, permit(40), 20, start + week + 99)).toBe(false);
	expect(await reserveHosted(db, permit(40), 20, start + week + 100)).toBe(true);
});

test("only trusted matching events can release a slot once", async () => {
	expect(await reserveHosted(db, permit(1), 1, start)).toBe(true);
	expect(await reconcileHosted(db, permit(1), "admitted", start)).toBe(true);
	expect(await reconcileHosted(db, permit(1), "admitted", start)).toBe(false);
	expect(await reconcileHosted(db, permit(1, "other"), "server-fault", start)).toBe(false);
	expect(await reserveHosted(db, permit(2), 1, start)).toBe(false);
	expect(await reconcileHosted(db, permit(1), "server-fault", start)).toBe(true);
	expect(await reconcileHosted(db, permit(1), "server-fault", start)).toBe(false);
	expect(await reserveHosted(db, permit(1), 1, start)).toBe(false);
	expect(await reserveHosted(db, permit(2), 1, start)).toBe(true);
	expect(await reserveHosted(db, permit(3), 1, start)).toBe(false);
	expect(await reserveHosted(db, permit(4, "other"), 1, start)).toBe(true);
	const rows = JSON.stringify(await db.all("SELECT * FROM hosted_usage"));
	expect(rows).not.toContain("lab");
	expect(rows).not.toContain("permit-");
});

test("unused permits expire, cannot be replayed and never accept invalid limits", async () => {
	for (const limit of [0, -1, 0.5, Infinity, NaN]) expect(await reserveHosted(db, permit(1), limit, start)).toBe(false);
	expect(await reserveHosted(db, permit(1), 1, start)).toBe(true);
	expect(await reserveHosted(db, permit(2), 1, start + 59999)).toBe(false);
	expect(await reconcileHosted(db, permit(1), "admitted", start + 60000)).toBe(false);
	expect(await reserveHosted(db, permit(2), 1, start + 60000)).toBe(true);
	expect(await reserveHosted(db, permit(1), 2, start + 60000)).toBe(false);
	await expect(reserveHosted(db, permit(3, ""), 2, start)).rejects.toThrow("Missing");
});
