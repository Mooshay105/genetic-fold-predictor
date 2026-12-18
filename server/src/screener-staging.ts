import { createReadStream } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readFile, rename, rm, statfs, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { Artifact, prepareScreener, verifyArtifact } from "./screener-update";

type StagingOptions = {
	root: string;
	manifest?: readonly Artifact[];
	skip: boolean;
	source: (file: Artifact) => AsyncIterable<Uint8Array>;
	progress: (message: string) => void;
};

async function current(root: string, files: readonly Artifact[]) {
	try {
		const record = JSON.parse(await readFile(join(root, "current.json"), "utf8"));
		if (typeof record.directory !== "string" || !/^bundle-[A-Za-z0-9]{6}$/.test(record.directory) ||
			JSON.stringify(record.files) !== JSON.stringify(files)) return false;
		const directory = join(root, record.directory);
		if (!(await lstat(directory)).isDirectory()) return false;
		for (const file of files) {
			const path = join(directory, file.name);
			const info = await lstat(path);
			if (!info.isFile() || info.size !== file.bytes) return false;
			await verifyArtifact(file, createReadStream(path));
		}
		return true;
	} catch {
		return false;
	}
}

export async function stageScreenerFiles(options: StagingOptions) {
	const { root, source, progress, skip, manifest } = options;
	return prepareScreener({
		skip, manifest, progress,
		verified: async files => {
			await mkdir(root, { recursive: true, mode: 0o700 });
			const info = await lstat(root);
			if (!info.isDirectory() || (info.mode & 0o077) !== 0 || info.uid !== process.getuid?.()) {
				throw new Error("Use a private staging directory owned by the current user.");
			}
			return current(root, files);
		},
		stage: async files => {
			const size = files.reduce((sum, file) => sum + file.bytes, 0);
			const disk = await statfs(root);
			if (!Number.isSafeInteger(size) || size > disk.bavail * disk.bsize) throw new Error("Insufficient staging space.");
			progress(`Staging ${size} bytes in ${root}`);
			const directory = await mkdtemp(join(root, "bundle-"));
			const pointer = directory + ".json";
			return {
				download: async file => {
					const handle = await open(join(directory, file.name), "wx", 0o600);
					try {
						let remaining = file.bytes;
						for await (const chunk of source(file)) {
							remaining -= chunk.byteLength;
							if (remaining < 0) throw new Error("Oversized screener artifact.");
							await handle.writeFile(chunk);
						}
						await handle.sync();
					} finally {
						await handle.close();
					}
				},
				read: file => createReadStream(join(directory, file.name)),
				activate: async () => {
					const record = JSON.stringify({ directory: basename(directory), files });
					await writeFile(pointer, record, { flag: "wx", mode: 0o600 });
					await rename(pointer, join(root, "current.json"));
				},
				discard: async () => {
					await rm(pointer, { force: true });
					await rm(directory, { recursive: true, force: true });
				},
			};
		},
	});
}
