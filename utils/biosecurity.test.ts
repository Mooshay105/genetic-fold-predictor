import { expect, test } from "bun:test";
import {
	NO_SCREENING_PROVIDER,
	SCREENING_FAILED,
	ScreeningProvider,
	ScreeningRequest,
	UNSCREENED,
	HOSTED_MUST_SCREEN,
	parseAllowUnscreened,
	serverScreeningPolicy,
	refusalStatus,
	screenJob,
	screeningMode,
	screeningSequences,
	siteScreeningPolicy,
} from "./biosecurity";

const request: ScreeningRequest = { kind: "fold", sequences: [{ id: "A", type: "protein", sequence: "MKTAYIAK" }], requester: "user_1" };
const provider = (screen: ScreeningProvider["screen"]): ScreeningProvider => ({ name: "test", screen });

test("fails closed without a provider unless unscreened jobs are allowed", async () => {
	expect(await screenJob(request, {})).toEqual({ allowed: false, reason: NO_SCREENING_PROVIDER });
	expect(await screenJob(request, { allowUnscreened: false })).toEqual({ allowed: false, reason: NO_SCREENING_PROVIDER });
	expect(await screenJob(request, { allowUnscreened: true })).toEqual({ allowed: true, provider: UNSCREENED });
});

test("passes the request to the provider and keeps its decision", async () => {
	const seen: ScreeningRequest[] = [];
	const allow = provider(async (input) => {
		seen.push(input);
		return { allowed: true, provider: "ignored", reference: "ref-1" };
	});
	expect(await screenJob(request, { provider: allow, allowUnscreened: true })).toEqual({ allowed: true, provider: "test", reference: "ref-1" });
	expect(seen).toEqual([request]);
	expect(await screenJob(request, { provider: provider(async () => ({ allowed: false, reason: " Sequence of concern. " })) })).toEqual({
		allowed: false,
		reason: "Sequence of concern.",
		provider: "test",
	});
	expect(await screenJob(request, { provider: provider(async () => ({ allowed: false, reason: "" })) })).toMatchObject({ allowed: false, reason: "This job was refused by biosecurity screening." });
});

test("a provider that throws or answers badly blocks the job, even when unscreened jobs are allowed", async () => {
	const broken = [
		provider(async () => {
			throw new Error("timeout");
		}),
		provider(async () => null as never),
		provider(async () => ({ allowed: true, unavailable: true }) as never),
		provider(async () => ({ allowed: "yes" }) as never),
	];
	for (const item of broken) {
		expect(await screenJob(request, { provider: item, allowUnscreened: true })).toEqual({ allowed: false, reason: SCREENING_FAILED, provider: "test", unavailable: true });
	}
});

test("refusalStatus is 503 for an unavailable provider and 403 for a refusal", () => {
	expect(refusalStatus({ unavailable: true })).toBe(503);
	expect(refusalStatus({})).toBe(403);
});

test("serverScreeningPolicy lets personal servers turn screening off but never hosted ones", () => {
	expect(serverScreeningPolicy({})).toEqual({ ok: true, policy: { allowUnscreened: false } });
	expect(serverScreeningPolicy({ FOLD_SERVER_ALLOW_UNSCREENED: "1" })).toEqual({ ok: true, policy: { allowUnscreened: true } });
	expect(serverScreeningPolicy({ FOLD_SERVER_HOSTED: "1" })).toEqual({ ok: true, policy: { allowUnscreened: false } });
	expect(serverScreeningPolicy({ FOLD_SERVER_HOSTED: "yes", FOLD_SERVER_ALLOW_UNSCREENED: "true" })).toEqual({ ok: false, message: HOSTED_MUST_SCREEN });
});

test("parseAllowUnscreened accepts only explicit yes values", () => {
	for (const value of ["1", "true", "TRUE", " yes "]) expect(parseAllowUnscreened(value)).toBe(true);
	for (const value of [undefined, "", "0", "false", "no", "on", "2"]) expect(parseAllowUnscreened(value)).toBe(false);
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
	expect(screeningMode({ allowUnscreened: true })).toBe("unscreened");
	expect(screeningMode({ provider: provider(async () => ({ allowed: true, provider: "x" })) })).toBe("provider");
});

test("siteScreeningPolicy fails closed unless BIOSECURITY_ALLOW_UNSCREENED is set", () => {
	expect(siteScreeningPolicy({})).toEqual({ allowUnscreened: false });
	expect(siteScreeningPolicy({ BIOSECURITY_ALLOW_UNSCREENED: "1" })).toEqual({ allowUnscreened: true });
	expect(siteScreeningPolicy({ BIOSECURITY_ALLOW_UNSCREENED: "0" })).toEqual({ allowUnscreened: false });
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
	expect(await screenJob(request, { provider: { ...clear, name: UNSCREENED } })).toMatchObject({ allowed: false, unavailable: true });
	const malformed = provider(async () => ({ allowed: true, reason: "incomplete", provider: "test" }));
	expect(await screenJob(request, { provider: malformed })).toMatchObject({ allowed: false, unavailable: true });
});
