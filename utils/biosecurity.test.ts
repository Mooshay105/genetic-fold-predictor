import { expect, test } from "bun:test";
import {
	NO_SCREENING_PROVIDER,
	SCREENING_FAILED,
	ScreeningProvider,
	ScreeningRequest,
	refusalStatus,
	screenJob,
	screeningMode,
	screeningSequences,
	siteScreeningAvailable,
} from "./biosecurity";

const request: ScreeningRequest = { kind: "fold", sequences: [{ id: "A", type: "protein", sequence: "MKTAYIAK" }], requester: "user_1" };
const provider = (screen: ScreeningProvider["screen"]): ScreeningProvider => ({ name: "test", screen });

test("all jobs require a provider even with a legacy policy", async () => {
	const legacy = { allowUnscreened: true, timeoutMs: 10 };
	for (const kind of ["fold", "design"] as const) {
		for (const policy of [{}, legacy]) {
			expect(screeningMode(policy)).toBe("required");
			expect(await screenJob({ ...request, kind }, policy)).toEqual({ allowed: false, reason: NO_SCREENING_PROVIDER, unavailable: true });
		}
	}
});

test("passes the request to the provider and keeps its decision", async () => {
	const seen: ScreeningRequest[] = [];
	const allow = provider(async (input) => {
		seen.push(input);
		return { allowed: true, provider: "ignored", reference: "ref-1", note: " Chain A was short. " };
	});
	expect(await screenJob(request, { provider: allow })).toEqual({ allowed: true, provider: "test", reference: "ref-1", note: "Chain A was short." });
	expect(await screenJob(request, { provider: provider(async () => ({ allowed: true, provider: "test", note: "   " })) })).toEqual({
		allowed: true,
		provider: "test",
	});
	expect(seen).toEqual([request]);
	expect(await screenJob(request, { provider: provider(async () => ({ allowed: false, reason: " Sequence of concern. " })) })).toEqual({
		allowed: false,
		reason: "Sequence of concern.",
		provider: "test",
	});
	expect(await screenJob(request, { provider: provider(async () => ({ allowed: false, reason: "" })) })).toMatchObject({ allowed: false, reason: "This job was refused by biosecurity screening." });
});

test("a provider that throws or answers badly blocks the job", async () => {
	const broken = [
		provider(async () => {
			throw new Error("timeout");
		}),
		provider(async () => null as never),
		provider(async () => ({ allowed: true, unavailable: true }) as never),
		provider(async () => ({ allowed: "yes" }) as never),
	];
	for (const item of broken) {
		expect(await screenJob(request, { provider: item })).toEqual({ allowed: false, reason: SCREENING_FAILED, provider: "test", unavailable: true });
	}
});

test("refusalStatus is 503 for an unavailable provider and 403 for a refusal", () => {
	expect(refusalStatus({ unavailable: true })).toBe(503);
	expect(refusalStatus({})).toBe(403);
});

test("screeningSequences keeps protein, DNA and RNA and skips ligands", () => {
	expect(
		screeningSequences([
			{ id: "A", type: "protein", sequence: "MK" },
			{ id: "B", type: "dna", sequence: "ACGT" },
			{ id: "C", type: "rna", sequence: "ACGU" },
			{ id: "L", type: "ligand" },
			{ id: "D", type: "protein", sequence: "" },
		]),
	).toEqual([
		{ id: "A", type: "protein", sequence: "MK" },
		{ id: "B", type: "dna", sequence: "ACGT" },
		{ id: "C", type: "rna", sequence: "ACGU" },
	]);
});

test("screeningMode describes the policy", () => {
	expect(screeningMode({})).toBe("required");
	expect(screeningMode({ provider: provider(async () => ({ allowed: true, provider: "x" })) })).toBe("provider");
});

test("an unresponsive provider is cancelled and cannot clear work after the deadline", async () => {
	let signal: AbortSignal | undefined;
	const slow = provider(async (_, cancellation) => {
		signal = cancellation;
		return new Promise(() => {});
	});
	expect(await screenJob(request, { provider: slow, timeoutMs: 5 })).toMatchObject({ allowed: false, unavailable: true });
	expect(signal?.aborted).toBe(true);
});

test("missing coverage and contradictory clearances fail closed", async () => {
	const clear = provider(async () => ({ allowed: true, provider: "test" }));
	expect(await screenJob({ ...request, sequences: [] }, { provider: clear })).toMatchObject({ allowed: false, unavailable: true });
	expect(await screenJob(request, { provider: { ...clear, name: "unscreened" } })).toMatchObject({ allowed: false, unavailable: true });
	const malformed = provider(async () => ({ allowed: true, reason: "incomplete", provider: "test" }));
	expect(await screenJob(request, { provider: malformed })).toMatchObject({ allowed: false, unavailable: true });
});

test("cancellation cannot be converted into a late pass and provider errors stay private", async () => {
	const late = provider(async (_, signal) => new Promise(resolve => {
		signal.addEventListener("abort", () => resolve({ allowed: true, provider: "test" }), { once: true });
	}));
	const error = provider(async () => { throw new Error("private diagnostic"); });
	for (const service of [late, error]) {
		const decision = await screenJob(request, { provider: service, timeoutMs: 5 });
		expect(decision).toEqual({ allowed: false, provider: "test", reason: SCREENING_FAILED, unavailable: true });
	}
});

test("siteScreeningAvailable needs the exact switch value", () => {
	expect(siteScreeningAvailable("1")).toBe(true);
	for (const value of [undefined, "", "0", "true", " 1"]) expect(siteScreeningAvailable(value)).toBe(false);
});

test("background screening allows a provider longer than the 45-second foreground limit", async () => {
	const provider = { name: "slow", screen: () => new Promise<{ allowed: true; provider: string }>((resolve) => setTimeout(() => resolve({ allowed: true, provider: "slow" }), 20)) };
	const sequences = [{ id: "A", type: "dna" as const, sequence: "ACGT" }];
	expect(await screenJob({ kind: "fold", sequences }, { provider, background: true, timeoutMs: 1000 })).toMatchObject({ allowed: true });
	expect(await screenJob({ kind: "fold", sequences }, { provider, background: true, timeoutMs: 5 })).toMatchObject({ allowed: false, unavailable: true });
});
