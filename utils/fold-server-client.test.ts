import { afterEach, expect, test } from "bun:test";
import { ServerConnection } from "./fold-server-api";
import {
	FoldServerError,
	cancelJob,
	checkServerUpdate,
	createJob,
	deleteJob,
	downloadJobArchive,
	getJobStructure,
	getServerInfo,
	getServerStatus,
	listJobs,
	retryJob,
	serverRequest,
	setServerAudit,
	startServerUpdate,
	updateJob,
} from "./fold-server-client";

const realFetch = globalThis.fetch;
const connection: ServerConnection = { url: "https://imac.example.ts.net", token: "secret-token" };

afterEach(() => {
	globalThis.fetch = realFetch;
});

type Call = { url: string; method: string; headers: Record<string, string>; body?: string };

function stubFetch(respond: (call: Call) => Response | Promise<Response>) {
	const calls: Call[] = [];
	globalThis.fetch = (async (url: string, init: RequestInit = {}) => {
		const call: Call = {
			url,
			method: init.method ?? "GET",
			headers: (init.headers ?? {}) as Record<string, string>,
			body: init.body as string | undefined,
		};
		calls.push(call);
		return respond(call);
	}) as unknown as typeof fetch;
	return calls;
}

test("sends the token, and a JSON content type only when there is a body", async () => {
	const calls = stubFetch(() => Response.json({ ok: true }));
	await serverRequest(connection, "/api/info");
	await serverRequest(connection, "/api/jobs", { method: "POST", body: { name: "x" } });
	expect(calls[0]).toEqual({
		url: "https://imac.example.ts.net/api/info",
		method: "GET",
		headers: { Authorization: "Bearer secret-token" },
		body: undefined,
	});
	expect(calls[1].headers).toEqual({ Authorization: "Bearer secret-token", "Content-Type": "application/json" });
	expect(calls[1].body).toBe('{"name":"x"}');
});

test("a single-engine server without job controls still exposes its queue", async () => {
	const info = { name: "fold-server", version: "0.2.2", engine: "boltz2", queued: 2, running: 1 };
	stubFetch(() => Response.json(info));
	expect(await getServerInfo(connection)).toEqual({
		...info,
		engines: ["boltz2"],
		supportsCancelAndRetry: false,
	});
});

test("server info keeps the screening types separate from a missing provider", async () => {
	stubFetch(() => Response.json({ engine: "boltz2", screening: "required", screeningInputs: ["dna"] }));
	expect(await getServerInfo(connection)).toMatchObject({ screening: "required", screeningInputs: ["dna"] });
});

test("worker counts indicate job controls even before engine lists were added", async () => {
	stubFetch(() => Response.json({ engine: "boltz2", workers: 1 }));
	expect(await getServerInfo(connection)).toMatchObject({ engines: ["boltz2"], supportsCancelAndRetry: true });
});

test("explicit engine lists take precedence even when no engines are installed", async () => {
	for (const engines of [[], ["boltz2", "chai1"]]) {
		stubFetch(() => Response.json({ engine: "boltz2", engines, workers: 1, role: "admin" }));
		expect(await getServerInfo(connection)).toMatchObject({ engines, supportsCancelAndRetry: true, role: "admin" });
	}
});

test("each helper calls the right path and method", async () => {
	const calls = stubFetch((call) => {
		if (call.method === "DELETE") return new Response(null, { status: 204 });
		if (call.url.endsWith("/api/jobs") && call.method === "GET") return Response.json({ jobs: [{ id: "a" }] });
		if (call.url.endsWith("/structure")) return Response.json({ text: "data_a", format: "cif" });
		return Response.json({ id: "a" });
	});
	await getServerInfo(connection);
	expect(await listJobs(connection)).toEqual([{ id: "a" }] as never);
	await createJob(connection, { name: "n", chains: [] });
	await updateJob(connection, "a/b", { name: "m" });
	await cancelJob(connection, "a/b");
	await retryJob(connection, "a/b");
	expect(await deleteJob(connection, "a")).toBeUndefined();
	expect(await getJobStructure(connection, "a")).toEqual({ text: "data_a", format: "cif" });
	expect(calls.map((call) => `${call.method} ${call.url.replace(connection.url, "")}`)).toEqual([
		"GET /api/info",
		"GET /api/jobs",
		"POST /api/jobs",
		"PATCH /api/jobs/a%2Fb",
		"POST /api/jobs/a%2Fb/cancel",
		"POST /api/jobs/a%2Fb/retry",
		"DELETE /api/jobs/a",
		"GET /api/jobs/a/structure",
	]);
});

test("downloadJobArchive returns the ZIP blob and surfaces HTTP or network errors", async () => {
	const calls = stubFetch(() => new Response(new Uint8Array([0x50, 0x4b, 0x03, 0x04]), { status: 200 }));
	const blob = await downloadJobArchive(connection, "a/b");
	expect(calls[0].url).toBe("https://imac.example.ts.net/api/jobs/a%2Fb/archive");
	expect(calls[0].headers).toEqual({ Authorization: "Bearer secret-token" });
	expect(new Uint8Array(await blob.arrayBuffer())).toEqual(new Uint8Array([0x50, 0x4b, 0x03, 0x04]));

	stubFetch(() => new Response("not ready", { status: 409 }));
	await expect(downloadJobArchive(connection, "a")).rejects.toMatchObject({
		status: 409,
		message: "Could not download archive (HTTP 409).",
	});

	stubFetch(() => {
		throw new TypeError("Failed to fetch");
	});
	await expect(downloadJobArchive(connection, "a")).rejects.toMatchObject({ status: 0 });
});

test("reports an unreachable server with status 0 and a hint about local network access", async () => {
	stubFetch(() => {
		throw new TypeError("NetworkError when attempting to fetch resource.");
	});
	const error = await getServerInfo(connection).catch((caught) => caught);
	expect(error).toBeInstanceOf(FoldServerError);
	expect(error.status).toBe(0);
	expect(error.message).toContain("Could not reach your fold server");
	expect(error.message).toContain("local network");
});

test("uses the server's error message, or the body text, or the status", async () => {
	stubFetch(() => Response.json({ error: "this job has already been predicted" }, { status: 409 }));
	await expect(updateJob(connection, "a", {})).rejects.toMatchObject({
		status: 409,
		message: "this job has already been predicted",
	});

	stubFetch(() => new Response("  Bad Gateway from the tunnel  ", { status: 502 }));
	await expect(getServerInfo(connection)).rejects.toMatchObject({ status: 502, message: "Bad Gateway from the tunnel" });

	stubFetch(() => new Response("", { status: 500 }));
	await expect(getServerInfo(connection)).rejects.toMatchObject({
		status: 500,
		message: "Your fold server returned HTTP 500.",
	});
});

test("explains a rejected token in plain words", async () => {
	stubFetch(() => Response.json({ error: "missing or wrong token" }, { status: 401 }));
	await expect(listJobs(connection)).rejects.toMatchObject({
		status: 401,
		message: "Your fold server rejected the token or ticket. Reconnect to it, or ask an organization admin to add its current link.",
	});
});

test("the admin helpers call the admin API", async () => {
	const calls = stubFetch((call) => Response.json(call.url.endsWith("/update") ? { version: "0.3.0" } : { ok: true }));
	await getServerStatus(connection);
	await checkServerUpdate(connection);
	expect(await startServerUpdate(connection)).toEqual({ version: "0.3.0" });
	await setServerAudit(connection, false);
	expect(calls.map((call) => `${call.method} ${call.url.slice(connection.url.length)}`)).toEqual([
		"GET /api/admin/status",
		"POST /api/admin/update/check",
		"POST /api/admin/update",
		"POST /api/admin/audit",
	]);
	expect(JSON.parse(calls[3].body ?? "")).toEqual({ enabled: false });
});

test("getJobStructure passes provenance from old and current servers through unchanged", async () => {
	const old = { text: "data_a", format: "cif", provenance: { model: "boltz2", backend: "fold-server", timestamp: "2025-01-01T00:00:00Z", msaMode: "single" } };
	const current = { ...old, provenance: { ...old.provenance, serverVersion: "0.9.0", modelRevision: "boltz-community/boltz-2@abc", weightsSha256: { "boltz2_conf.ckpt": "f00" } } };
	for (const body of [old, current]) {
		stubFetch(() => Response.json(body));
		expect(await getJobStructure(connection, "a")).toEqual(body as never);
	}
});

test("server info keeps a plain alignment host and drops anything else", async () => {
	for (const [msaHost, kept] of [["msa.uni.example:8443", true], ["[::1]:8080", true], ["<b>evil</b>", false], ["a b", false], [42, false], ["x".repeat(256), false]] as const) {
		stubFetch(() => Response.json({ engine: "boltz2", msaMode: "local", msaHost }));
		const info = await getServerInfo(connection);
		expect(info.msaHost).toBe(kept ? msaHost : undefined);
	}
});
