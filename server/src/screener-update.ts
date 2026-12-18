import { createHash } from "node:crypto";

export type Artifact = Readonly<{
	name: string;
	version: string;
	bytes: number;
	sha256: string;
}>;

type StagingArea = {
	download: (artifact: Artifact) => Promise<void>;
	read: (artifact: Artifact) => AsyncIterable<Uint8Array>;
	activate: () => Promise<void>;
	discard: () => Promise<void>;
};

type UpdateOptions = {
	skip: boolean;
	manifest?: readonly Artifact[];
	verified: (manifest: readonly Artifact[]) => Promise<boolean>;
	stage: (files: readonly Artifact[]) => Promise<StagingArea>;
	progress: (message: string) => void;
};

export async function prepareScreener(options: UpdateOptions) {
	if (options.skip) return "skipped";
	const files = options.manifest?.map(file => Object.freeze({ ...file }));
	if (!files?.length) return "unconfigured";
	if (new Set(files.map((file) => file.name.toLowerCase())).size !== files.length || files.some((file) =>
		!/^\w[\w.-]*$/.test(file.name) || !/^\d+\.\d+\.\d+$/.test(file.version) ||
		!Number.isSafeInteger(file.bytes) || file.bytes <= 0 || !/^[a-f0-9]{64}$/.test(file.sha256)
	)) throw new Error("Invalid screener manifest.");
	Object.freeze(files);
	if (await options.verified(files)) return "current";
	const staging = await options.stage(files);
	try {
		for (const file of files) {
			options.progress(`Staging ${file.name} ${file.version} (${file.bytes} bytes)`);
			await staging.download(file);
			await verifyArtifact(file, staging.read(file));
		}
		await staging.activate();
		return "updated";
	} catch (error) {
		await staging.discard();
		throw error;
	}
}

export async function verifyArtifact(file: Artifact, chunks: AsyncIterable<Uint8Array>) {
	let size = 0;
	const hash = createHash("sha256");
	for await (const chunk of chunks) {
		size += chunk.byteLength;
		if (size > file.bytes) throw new Error("Oversized screener artifact.");
		hash.update(chunk);
	}
	if (size !== file.bytes) throw new Error("Incomplete screener artifact.");
	if (hash.digest("hex") !== file.sha256) throw new Error("Screener checksum mismatch.");
}
