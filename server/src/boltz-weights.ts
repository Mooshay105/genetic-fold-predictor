import { createHash, randomUUID } from "node:crypto";
import { createReadStream, existsSync } from "node:fs";
import { link, mkdir, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";

/** Immutable Hugging Face revisions and SHA-256 digests of the upstream MIT checkpoints. */
const BOLTZ_WEIGHTS = {
	boltz1: {
		repo: "boltz-community/boltz-1",
		revision: "7c1d83b779e4c65ecc37dfdf0c6b2788076f31e1",
		files: { "boltz1_conf.ckpt": "fea245d912c570ec117b2277c2719f312a6fc109c07b6f6ef741690ee775c2f5" },
	},
	boltz2: {
		repo: "boltz-community/boltz-2",
		revision: "6fdef46d763fee7fbb83ca5501ccceff43b85607",
		files: {
			"boltz2_conf.ckpt": "090e82ac8c92f5e943fa1b39e7410a44027bea7243c0bbb3caa67a77fc1428e1",
			"boltz2_aff.ckpt": "dcc5cd3722b1c9eaa34267e4ae32f55cbbf1963f4c19319381ccfa30fdd2ca9e",
		},
	},
};

type Download = (url: string, init: { signal: AbortSignal }) => Promise<Response>;

async function* chunks(body: ReadableStream<Uint8Array>) {
	const reader = body.getReader();
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) return;
			yield value;
		}
	} finally {
		await reader.cancel();
	}
}

async function verify(path: string, expected: string, signal: AbortSignal) {
	const hash = createHash("sha256");
	for await (const chunk of createReadStream(path, { signal })) hash.update(chunk);
	if (hash.digest("hex") !== expected) throw new Error("Boltz checkpoint failed SHA-256 verification.");
}

export async function ensureCheckpoint(
	cache: string, name: string, source: string, expected: string, signal: AbortSignal, download: Download,
) {
	const path = join(cache, name);
	if (existsSync(path)) return verify(path, expected, signal);
	const response = await download(source + name, { signal });
	if (!response.ok || !response.body) throw new Error(`Could not retrieve ${name} from Hugging Face (HTTP ${response.status}).`);
	const temporary = path + "." + randomUUID();
	try {
		await writeFile(temporary, chunks(response.body), { flag: "wx", signal });
		await verify(temporary, expected, signal);
		try {
			await link(temporary, path);
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
			await verify(path, expected, signal);
		}
	} finally {
		await rm(temporary, { force: true });
	}
}

export async function ensureBoltzWeights(
	model: keyof typeof BOLTZ_WEIGHTS, signal: AbortSignal,
	cache = process.env.BOLTZ_CACHE || join(homedir(), ".boltz"), download: Download = fetch,
): Promise<string> {
	if (!isAbsolute(cache)) throw new Error("BOLTZ_CACHE must be an absolute path.");
	await mkdir(cache, { recursive: true });
	const { repo, revision, files } = BOLTZ_WEIGHTS[model];
	const source = `https://huggingface.co/${repo}/resolve/${revision}/`;
	for (const [name, expected] of Object.entries(files)) {
		await ensureCheckpoint(cache, name, source, expected, signal, download);
	}
	return cache;
}

/**
 * Returns the pinned weights a Boltz run was verified against, for its provenance.
 * @param model `boltz1` or `boltz2`.
 * @returns The Hugging Face repository and revision as `repo@revision`, and each checkpoint's SHA-256 digest by file name.
 */
export function boltzWeightsPins(model: keyof typeof BOLTZ_WEIGHTS): { modelRevision: string; weightsSha256: Record<string, string> } {
	const { repo, revision, files } = BOLTZ_WEIGHTS[model];
	return { modelRevision: `${repo}@${revision}`, weightsSha256: { ...files } };
}
