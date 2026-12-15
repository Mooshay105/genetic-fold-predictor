import { expect, test } from "bun:test";
import { loadViewer } from "./viewer-loader";

test("the viewer shares pending downloads, releases failed scripts and allows retry", async () => {
	let script: HTMLScriptElement;
	let timeout: (() => void) | undefined;
	let appended = 0;
	let removed = 0;
	const host = {
		document: {
			createElement: () => ({ remove: () => removed++ }),
			head: {
				append(node: HTMLScriptElement) {
					script = node;
					appended++;
				},
			},
		},
		setTimeout(callback: () => void) {
			timeout = callback;
			return 1;
		},
		clearTimeout() {
			timeout = undefined;
		},
	} as unknown as Window;
	const first = loadViewer(host);
	expect(loadViewer(host)).toBe(first);
	expect(appended).toBe(1);
	expect(script!.integrity).toStartWith("sha384-");
	expect(script!.crossOrigin).toBe("anonymous");
	script!.onerror?.(new Event("error"));
	await expect(first).rejects.toThrow();
	expect(timeout).toBeUndefined();

	const stalled = loadViewer(host);
	const stalledScript = script!;
	timeout!();
	await expect(stalled).rejects.toThrow();
	expect(removed).toBe(1);
	const resumed = loadViewer(host);
	expect(appended).toBe(2);
	stalledScript.onerror?.(new Event("error"));
	await expect(resumed).rejects.toThrow();

	const missingLibrary = loadViewer(host);
	script!.onload?.(new Event("load"));
	await expect(missingLibrary).rejects.toThrow();
	expect(removed).toBe(3);

	const retry = loadViewer(host);
	host.$3Dmol = { createViewer: () => { throw new Error("unused"); } };
	script!.onload?.(new Event("load"));
	expect(await retry).toBe(host.$3Dmol);
	expect(await loadViewer(host)).toBe(host.$3Dmol);
	expect(appended).toBe(4);
	expect(timeout).toBeUndefined();
});

test("a script that arrives after the timeout serves the next call without a new download", async () => {
	let script: HTMLScriptElement;
	let timeout: (() => void) | undefined;
	let appended = 0;
	const host = {
		document: {
			createElement: () => ({ remove: () => {} }),
			head: {
				append(node: HTMLScriptElement) {
					script = node;
					appended++;
				},
			},
		},
		setTimeout(callback: () => void) {
			timeout = callback;
			return 1;
		},
		clearTimeout() {
			timeout = undefined;
		},
	} as unknown as Window;
	const slow = loadViewer(host);
	timeout!();
	await expect(slow).rejects.toThrow();
	host.$3Dmol = { createViewer: () => { throw new Error("unused"); } };
	script!.onload?.(new Event("load"));
	expect(await loadViewer(host)).toBe(host.$3Dmol);
	expect(appended).toBe(1);
});
