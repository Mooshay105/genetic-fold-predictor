import { expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { prepareScreener } from "./screener-update";

const file = { name: "fixture", version: "1.0.0", bytes: 4, sha256: createHash("sha256").update("test").digest("hex") };

function fixture(content: string) {
	const events: string[] = [];
	let active = false;
	const options = {
		manifest: [file],
		skip: false,
		verified: async () => active,
		progress: () => {},
		stage: async () => ({
			download: async () => {
				events.push("download");
				if (content === "offline") throw new Error("offline");
			},
			async *read() {
				yield Buffer.from(content.slice(0, 2));
				yield Buffer.from(content.slice(2));
			},
			activate: async () => { active = true; events.push("activate"); },
			discard: async () => { events.push("discard"); },
		}),
	};
	return { events, options };
}

test("verify all staged files before activation and reuse a verified installation", async () => {
	const { events, options } = fixture("test");
	options.manifest.push({ ...file, name: "database" });
	expect(await prepareScreener(options)).toBe("updated");
	expect(await prepareScreener(options)).toBe("current");
	expect(events).toEqual(["download", "download", "activate"]);
});

test("refuse offline, partial, oversized and corrupt downloads and discard staged data", async () => {
	for (const [contents, message] of [["offline", "offline"], ["te", "Incomplete"], ["tests", "Oversized"], ["xxxx", "checksum"]]) {
		const { events, options } = fixture(contents);
		await expect(prepareScreener(options)).rejects.toThrow(message);
		expect(events).toEqual(["download", "discard"]);
	}
});

test("skip and missing pins never touch an installation", async () => {
	const { events, options } = fixture("test");
	expect(await prepareScreener({ ...options, skip: true })).toBe("skipped");
	expect(await prepareScreener({ ...options, manifest: [] })).toBe("unconfigured");
	for (const bad of [{ name: "../bad" }, { version: "latest" }, { sha256: "" }, { bytes: 0 }]) {
		await expect(prepareScreener({ ...options, manifest: [{ ...file, ...bad }] })).rejects.toThrow("Invalid");
	}
	expect(events).toEqual([]);
});
