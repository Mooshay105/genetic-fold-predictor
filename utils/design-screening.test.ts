import { expect, test } from "bun:test";
import { reviewDesign } from "./design-screening";

const chain = { id: "one", type: "protein", sequence: "private-input" } as const;
const request = { requester: "member", coverage: { sequences: [chain], expectedChains: 1 } };

for (const stage of ["input", "output"] as const) {
	test(stage + " refusals disclose only metadata", async () => {
		const records: unknown[] = [];
		const result = await reviewDesign({ ...request, stage }, {
			provider: { name: "fake", screen: async () => ({ allowed: false, reason: chain.sequence }) },
			record: (entry) => records.push(entry),
		});
		expect(result?.status).toBe(403);
		expect(records).toEqual([{ stage, at: expect.any(String), kind: "design", provider: "fake", requester: "member", outcome: "refused" }]);
		expect(JSON.stringify(result)).not.toContain(chain.sequence);
	});

	test(stage + " needs a complete review and an available provider", async () => {
		const records: unknown[] = [];
		const record = (entry: unknown) => records.push(entry);
		const policy = { record, provider: { name: "fake", screen: async () => ({ allowed: true, provider: "fake" } as const) } };
		expect(await reviewDesign({ ...request, stage }, policy)).toBeNull();
		expect((await reviewDesign({ ...request, stage }, { record }))?.status).toBe(503);
		for (const sequences of [[], [chain], [chain, chain]]) {
			expect((await reviewDesign({ ...request, stage, coverage: { sequences, expectedChains: 2 } }, policy))?.status).toBe(503);
		}
		expect(records).toHaveLength(4);
	});
}
