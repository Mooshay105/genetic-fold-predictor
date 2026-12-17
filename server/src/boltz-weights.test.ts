import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { boltzWeightsPins, ensureBoltzWeights, ensureCheckpoint } from "./boltz-weights";

let dir: string;
const signal = new AbortController().signal;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), "fold-weights-"));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

test("only verified checkpoints enter the cache and altered files are rejected without replacement", async () => {
	const hash = createHash("sha256").update("approved").digest("hex");
	let requests = 0;
	const check = (data: string) => ensureCheckpoint(dir, "test.ckpt", "https://example.test/", hash, signal, async () => {
		requests++;
		return new Response(data);
	});
	await expect(check("incorrect")).rejects.toThrow("SHA-256");
	expect(readdirSync(dir)).toEqual([]);
	await check("approved");
	await check("unused");
	writeFileSync(join(dir, "test.ckpt"), "altered");
	await expect(check("approved")).rejects.toThrow("SHA-256");
	expect(requests).toBe(2);
});

test("Boltz uses revision-pinned open checkpoints with no gateway fallback", async () => {
	for (const model of ["boltz1", "boltz2"] as const) {
		const requests: string[] = [];
		await expect(ensureBoltzWeights(model, signal, dir, async (url) => {
			requests.push(url);
			return new Response(null, { status: 503 });
		})).rejects.toThrow("HTTP 503");
		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatch(/^https:\/\/huggingface\.co\/boltz-community\/boltz-[12]\/resolve\/[a-f0-9]{40}\/boltz[12]_conf.ckpt$/);
	}
});

test("boltzWeightsPins reports the pinned revision and digests used for verification", async () => {
	const pins = boltzWeightsPins("boltz2");
	expect(pins.modelRevision).toMatch(/^boltz-community\/boltz-2@[a-f0-9]{40}$/);
	expect(Object.keys(pins.weightsSha256).sort()).toEqual(["boltz2_aff.ckpt", "boltz2_conf.ckpt"]);
	for (const digest of Object.values(pins.weightsSha256)) expect(digest).toMatch(/^[a-f0-9]{64}$/);
	expect(boltzWeightsPins("boltz1").modelRevision).toMatch(/^boltz-community\/boltz-1@[a-f0-9]{40}$/);
	const requests: string[] = [];
	await ensureBoltzWeights("boltz2", signal, dir, async (url) => {
		requests.push(url);
		return new Response(null, { status: 503 });
	}).catch(() => {});
	expect(requests[0]).toContain(`/resolve/${pins.modelRevision.split("@")[1]}/`);
});
