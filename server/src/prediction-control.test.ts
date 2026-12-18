import { expect, test } from "bun:test";
import { checkPredictions, guardedProvider, guardedRunner, PREDICTIONS_PAUSED } from "./prediction-control";
import { testProvider } from "./screening-fixture";

const signal = new AbortController().signal;

test("only an exact permission response authorizes work, without sending job data", async () => {
	expect(await checkPredictions(async (url, init) => {
		expect(url).toBe("https://protein-fold-predictor.malcolmjh.com/api/predictions");
		expect(init).toMatchObject({ credentials: "omit", cache: "no-store", redirect: "error" });
		expect(init.headers).toBeUndefined();
		expect(init.body).toBeUndefined();
		return new Response("enabled");
	})).toBe(true);
	for (const probe of [
		async () => new Response("enabled", { status: 503 }),
		async () => new Response("paused"),
		async () => new Response("<html>enabled</html>"),
		async () => { throw new Error("offline"); },
	]) expect(await checkPredictions(probe)).toBe(false);
});

test("paused checks prevent the screener and engine from starting", async () => {
	let called = false;
	const check = async () => false;
	const provider = guardedProvider({ name: "test", screen: async () => {
		called = true;
		return { allowed: true, provider: "test" };
	} }, check);
	await expect(provider.screen({ kind: "fold", sequences: [] }, signal)).rejects.toThrow(PREDICTIONS_PAUSED);
	const runner = guardedRunner(async () => { called = true; return "output"; }, check);
	await expect(runner("test", [], signal)).rejects.toThrow(PREDICTIONS_PAUSED);
	expect(called).toBe(false);
});

test("permission never overrides a refusal and is checked again before returning results", async () => {
	let checks = 0;
	const provider = guardedProvider({ ...testProvider, screen: async () => ({ allowed: false, reason: "refused" }) }, async () => ++checks === 1);
	expect(await provider.screen({ kind: "fold", sequences: [] }, signal)).toMatchObject({ allowed: false });
	let enabled = true;
	const runner = guardedRunner(async () => { enabled = false; return "output"; }, async () => enabled);
	await expect(runner("test", [], signal)).rejects.toThrow(PREDICTIONS_PAUSED);
	expect(await guardedRunner(async () => "output", async () => true)("test", [], signal)).toBe("output");
});

test("revocation aborts an active engine even if it returns output on cancellation", async () => {
	let enabled = true;
	const runner = guardedRunner(async (_id, _chains, active) => {
		enabled = false;
		return new Promise<string>((resolve) => active.addEventListener("abort", () => resolve("output")));
	}, async () => enabled, 5);
	await expect(runner("test", [], signal)).rejects.toThrow(PREDICTIONS_PAUSED);
});
