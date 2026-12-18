import { mock, afterEach, beforeEach, describe, expect, test } from "bun:test";
import { createClerkServerMock, resetClerkMock } from "./clerk-test-mock";

mock.module("@clerk/nextjs/server", () => createClerkServerMock());
const { runProteinMpnn, runRfd4Proteina, runRfdiffusion } = await import("./design-actions");

const realFetch = globalThis.fetch;
const realFlag = process.env.FEATURE_DESIGN;
const realScreening = process.env.BIOSECURITY_ALLOW_UNSCREENED;
let fetchCalls = 0;

beforeEach(() => {
	resetClerkMock({ session: { userId: "design-test" }, disallowLookups: true });
	fetchCalls = 0;
	globalThis.fetch = (async () => {
		fetchCalls++;
		throw new Error("unexpected fetch");
	}) as unknown as typeof fetch;
	process.env.FEATURE_DESIGN = "1";
});

afterEach(() => {
	globalThis.fetch = realFetch;
	if (realFlag === undefined) delete process.env.FEATURE_DESIGN;
	else process.env.FEATURE_DESIGN = realFlag;
	if (realScreening === undefined) delete process.env.BIOSECURITY_ALLOW_UNSCREENED;
	else process.env.BIOSECURITY_ALLOW_UNSCREENED = realScreening;
});

describe("design actions", () => {
	test("are unavailable while FEATURE_DESIGN is off, whatever the input", async () => {
		delete process.env.FEATURE_DESIGN;
		const off = { ok: false, status: 404 };
		expect(await runRfdiffusion({ contigs: "80-120" })).toMatchObject(off);
		expect(await runRfdiffusion({ contigs: "" })).toMatchObject(off);
		expect(await runProteinMpnn({ inputPdb: "ATOM" })).toMatchObject(off);
		expect(await runRfd4Proteina({ task: "generation", inputCif: "data_x" })).toMatchObject(off);
		process.env.FEATURE_DESIGN = "0";
		expect(await runRfdiffusion({ contigs: "80-120" })).toMatchObject(off);
		expect(fetchCalls).toBe(0);
	});

	test("refuse valid input while no biosecurity screening provider is configured", async () => {
		delete process.env.BIOSECURITY_ALLOW_UNSCREENED;
		const blocked = { ok: false, status: 503 };
		expect(await runRfdiffusion({ contigs: "80-120" })).toMatchObject(blocked);
		expect(await runProteinMpnn({ inputPdb: "ATOM 1 CA ALA A 1\nEND\n" })).toMatchObject(blocked);
		expect(await runRfd4Proteina({ task: "generation", inputCif: "data_in\n_atom_site.id\n" })).toMatchObject(blocked);
		expect(fetchCalls).toBe(0);
	});

	test("reject unscreened design even when the old opt-out is set", async () => {
		process.env.BIOSECURITY_ALLOW_UNSCREENED = "1";
		const none = { ok: false, status: 503 };
		expect(await runRfdiffusion({ contigs: "80-120", hotspotRes: ["A50"], diffusionSteps: 40 })).toMatchObject(none);
		expect(await runProteinMpnn({ inputPdb: "ATOM 1 CA ALA A 1\nEND\n", numSeqPerTarget: 2, samplingTemp: 0.2 })).toMatchObject(none);
		expect(await runRfd4Proteina({ task: "generation", inputCif: "data_in\n_atom_site.id\n", numReplicates: 2 })).toMatchObject(none);
		expect(fetchCalls).toBe(0);
	});

	test("validate inputs before anything else when the flag is on", async () => {
		const bad = (value: unknown) => value as never;
		const invalid = { ok: false, status: 400 };
		expect(await runRfdiffusion(bad(undefined))).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "" })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "A".repeat(501) })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "80-120", diffusionSteps: 51 })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "80-120", diffusionSteps: 0 })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "80-120", inputPdb: "A".repeat(900_001) })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: bad(5) })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "80", inputPdb: bad({}) })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "80", hotspotRes: bad("A50") })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "80", hotspotRes: bad([1]) })).toMatchObject(invalid);
		expect(await runRfdiffusion({ contigs: "80", hotspotRes: Array.from({ length: 201 }, () => "A1") })).toMatchObject(invalid);
		expect(await runProteinMpnn(bad(undefined))).toMatchObject(invalid);
		expect(await runProteinMpnn({ inputPdb: "" })).toMatchObject(invalid);
		expect(await runProteinMpnn({ inputPdb: bad(["x"]) })).toMatchObject(invalid);
		expect(await runProteinMpnn({ inputPdb: "A".repeat(900_001) })).toMatchObject(invalid);
		expect(await runProteinMpnn({ inputPdb: "ATOM", numSeqPerTarget: 99 })).toMatchObject(invalid);
		expect(await runProteinMpnn({ inputPdb: "ATOM", samplingTemp: 2 })).toMatchObject(invalid);
		expect(await runRfd4Proteina({ task: "bad" as "generation", inputCif: "x" })).toMatchObject(invalid);
		expect(await runRfd4Proteina({ task: "generation", inputCif: bad(1) })).toMatchObject(invalid);
		expect(await runRfd4Proteina({ task: "generation", inputCif: "  " })).toMatchObject(invalid);
		expect(await runRfd4Proteina({ task: "generation", inputCif: "A".repeat(900_001) })).toMatchObject(invalid);
		expect(await runRfd4Proteina({ task: "generation", inputCif: "x", numReplicates: 9 })).toMatchObject(invalid);
		expect(fetchCalls).toBe(0);
	});
});
