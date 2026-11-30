import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ICON } from "./icon";
import { Job } from "../../utils/fold-server-api";
import { UiOptions, UiState, createUiHandler, isLoopback, toUiJob } from "./ui";

const TOKEN = "ui-token-0123456789";

const state: UiState = {
	version: "0.2.0",
	startedAt: "2026-11-29T00:00:00.000Z",
	dataDir: "/data",
	apiAddress: "127.0.0.1:8765",
	link: `http://127.0.0.1:8765/#token=${TOKEN}`,
	boltz: { command: "boltz", found: true, accelerator: "cpu", msaServer: false, memoryLimit: "75%" },
	system: {
		cores: 4,
		cpuPercent: 50,
		load: 2,
		memory: { used: 8 * 1024 ** 3, total: 16 * 1024 ** 3 },
		swap: { used: 1024 ** 3, total: 8 * 1024 ** 3 },
	},
	jobs: [],
	log: [{ at: "2026-11-29T00:00:00.000Z", text: "hello" }],
	canUpdate: true,
	channel: "stable",
	available: null,
	emergencyUpdates: true,
	update: null,
};

function handler(overrides: Partial<UiOptions> = {}) {
	let updates = 0;
	const handle = createUiHandler({
		state: () => state,
		token: TOKEN,
		requireToken: false,
		checkUpdate: async () => ({ current: "0.2.0", latest: "0.2.1", available: true, url: "", channel: "stable", newer: [] }),
		update: async () => {
			updates++;
			return { version: "0.2.1" };
		},
		...overrides,
	});
	return { handle, updates: () => updates };
}

function request(path: string, init: { method?: string; host?: string; headers?: Record<string, string> } = {}) {
	return new Request(`http://localhost:8766${path}`, {
		method: init.method ?? "GET",
		headers: { Host: init.host ?? "localhost:8766", ...init.headers },
	});
}

test("knows which listen addresses are loopback", () => {
	expect(isLoopback("127.0.0.1")).toBe(true);
	expect(isLoopback("localhost")).toBe(true);
	expect(isLoopback("::1")).toBe(true);
	expect(isLoopback("127.0.0.2")).toBe(false);
	expect(isLoopback("127.evil.com")).toBe(false);
	expect(isLoopback("127.0.0.1.evil.com")).toBe(false);
	expect(isLoopback("0.0.0.0")).toBe(false);
	expect(isLoopback("192.168.1.5")).toBe(false);
});

test("the status page's script parses", async () => {
	const { handle } = handler();
	const html = await (await handle(request("/"))).text();
	const script = html.match(/<script>([\s\S]*)<\/script>/)?.[1];
	expect(script).toBeDefined();
	expect(() => new Function(script ?? "")).not.toThrow();
});

test("serves the page and state on loopback without a token", async () => {
	const { handle } = handler();
	const page = await handle(request("/"));
	expect(page.status).toBe(200);
	expect(await page.text()).toContain("<title>fold-server</title>");
	const body = await (await handle(request("/ui/state"))).json();
	expect(body.link).toBe(state.link);
});

test("refuses other Host headers on loopback, which blocks DNS rebinding", async () => {
	const { handle } = handler();
	expect((await handle(request("/ui/state", { host: "evil.example:8766" }))).status).toBe(421);
	expect((await handle(request("/ui/state", { host: "127.0.0.1:8766" }))).status).toBe(200);
});

test("needs the token when the UI is reachable from other machines", async () => {
	const { handle } = handler({ requireToken: true });
	expect((await handle(request("/", { host: "imac:8766" }))).status).toBe(200);
	expect((await handle(request("/ui/state", { host: "imac:8766" }))).status).toBe(401);
	const ok = await handle(request("/ui/state", { host: "imac:8766", headers: { Authorization: `Bearer ${TOKEN}` } }));
	expect(ok.status).toBe(200);
});

test("update actions need the page's custom header", async () => {
	const { handle, updates } = handler();
	expect((await handle(request("/ui/update", { method: "POST" }))).status).toBe(403);
	expect(updates()).toBe(0);
	const check = await handle(request("/ui/update/check", { method: "POST", headers: { "X-Fold-Server": "1" } }));
	expect((await check.json()).available).toBe(true);
	const update = await handle(request("/ui/update", { method: "POST", headers: { "X-Fold-Server": "1" } }));
	expect(update.status).toBe(202);
	expect(updates()).toBe(1);
});

test("reports update failures", async () => {
	const { handle } = handler({
		update: async () => {
			throw new Error("no network");
		},
	});
	const response = await handle(request("/ui/update", { method: "POST", headers: { "X-Fold-Server": "1" } }));
	expect(response.status).toBe(502);
	expect((await response.json()).error).toBe("no network");
});

test("summarises jobs for the status page without their sequences", () => {
	const job: Job = {
		id: "j1",
		name: "complex",
		status: "failed",
		chains: [
			{ id: "A", type: "protein", sequence: "MGREE" },
			{ id: "B", type: "rna", sequence: "ACGU" },
		],
		createdAt: "2026-11-29T00:00:00.000Z",
		updatedAt: "2026-11-29T00:01:00.000Z",
		startedAt: "2026-11-29T00:00:10.000Z",
		finishedAt: "2026-11-29T00:00:20.000Z",
		error: "boom",
	};
	expect(toUiJob(job)).toEqual({
		id: "j1",
		name: "complex",
		status: "failed",
		position: undefined,
		chains: 2,
		residues: 9,
		createdAt: "2026-11-29T00:00:00.000Z",
		startedAt: "2026-11-29T00:00:10.000Z",
		finishedAt: "2026-11-29T00:00:20.000Z",
		error: "boom",
	});
	expect(JSON.stringify(toUiJob(job))).not.toContain("MGREE");
});

test("serves the icon without a token and links it from the page", async () => {
	const { handle } = handler({ requireToken: true });
	const icon = await handle(request("/favicon.svg", { host: "example.com:8766" }));
	expect(icon.status).toBe(200);
	expect(icon.headers.get("Content-Type")).toBe("image/svg+xml");
	expect(await icon.text()).toBe(ICON);
	const page = await (await handle(request("/", { host: "example.com:8766" }))).text();
	expect(page).toContain('<link rel="icon" type="image/svg+xml" href="/favicon.svg">');
});

test("the icon keeps the site's helix", () => {
	const site = readFileSync(join(import.meta.dir, "../../app/icon.svg"), "utf8");
	const helix = site.match(/<path d="([^"]+)"/)?.[1];
	expect(helix).toBeTruthy();
	expect(ICON).toContain(helix as string);
});
