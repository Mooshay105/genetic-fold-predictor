import { expect, test } from "bun:test";
import { serverActionResult } from "./server-action-result";

test("server settings preserve known outcomes and hide transport error details", async () => {
	for (const result of [{ ok: true, value: [] }, { ok: false, message: "Denied" }] as const) {
		expect(await serverActionResult(Promise.resolve(result))).toBe(result);
	}
	const result = await serverActionResult(Promise.reject(new Error("private")));
	expect(result).toMatchObject({ ok: false, message: expect.stringContaining("Refresh") });
	expect(JSON.stringify(result)).not.toContain("private");
});
