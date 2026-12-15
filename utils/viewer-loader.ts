type ViewerLibrary = NonNullable<Window["$3Dmol"]>;
const loading = new WeakMap<Window, Promise<ViewerLibrary>>();
const stalled = new WeakMap<Window, HTMLScriptElement>();

/**
 * Loads the viewer script once across concurrent consumers and allows retries after failure.
 * @param host Browser window providing the document, library and timers.
 * @returns The loaded library, or a rejection on script failure or after a minute without an answer; a script that
 *   times out keeps downloading, and a retry waits on that same script instead of fetching it again.
 */
export function loadViewer(host: Window = window): Promise<ViewerLibrary> {
	if (host.$3Dmol) return Promise.resolve(host.$3Dmol);
	const pending = loading.get(host);
	if (pending) return pending;
	const request = new Promise<ViewerLibrary>((resolve, reject) => {
		const previous = stalled.get(host);
		const script = previous ?? host.document.createElement("script");
		const finish = () => {
			host.clearTimeout(timeout);
			stalled.delete(host);
			script.onload = script.onerror = null;
			if (host.$3Dmol) resolve(host.$3Dmol);
			else {
				script.remove();
				reject(new Error("Viewer unavailable"));
			}
		};
		const timeout = host.setTimeout(() => {
			stalled.set(host, script);
			reject(new Error("Viewer download timed out"));
		}, 60000);
		script.onload = script.onerror = finish;
		if (previous) return;
		script.integrity = "sha384-OsczYbldvrHgslr9fFp/i4GiLSeuw9l+QIlv99ITw8soOwXcoGeflFMLg+CU/X1d";
		script.crossOrigin = "anonymous";
		script.src = "https://cdn.jsdelivr.net/npm/3dmol@2.5.5/build/3Dmol-min.js";
		host.document.head.append(script);
	}).finally(() => {
		loading.delete(host);
	});
	loading.set(host, request);
	return request;
}
