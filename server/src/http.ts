import { randomUUID } from "node:crypto";
import { workDisabled } from "../../utils/features";
import {
	Job,
	ServerInfo,
	ServerMsaMode,
	readChains,
	readConstraints,
	readModel,
	readName,
	readOptions,
	readTemplates,
	serverMsaProblem,
} from "../../utils/fold-server-api";
import { ScreeningPolicy, refusalStatus, screenJob, screeningMode, screeningSequences } from "../../utils/biosecurity";
import { AuditLog, recordScreeningRefusal, toScreeningClearance } from "./audit";
import { AF3_WARNING, LocalEngine, MODEL_LABELS, engineInstallHint, validateChainsForModel } from "../../utils/models";
import { buildJobArchive } from "../../utils/zip";
import { TokenIdentity, resolveToken } from "./config";
import { errorText } from "./log";
import { PREDICTIONS_PAUSED } from "./prediction-control";
import { JobQueue } from "./queue";
import { AdminOptions } from "./status";
import { JobPatch, JobStore } from "./store";

/**
 * Origins allowed to call the API from a browser unless `--origin` adds more.
 * The site's old hostname stays until it only redirects to the new one.
 */
export const DEFAULT_ORIGINS = [
	"https://protein-fold-predictor.malcolmjh.com",
	"https://genetic-fold-predictor.malcolmjh.com",
];

/** Largest request body the API reads, in bytes (10 MB to allow custom MSAs and templates). */
export const MAX_BODY_BYTES = 10_000_000;

/** What the request handler needs. */
export type HandlerOptions = {
	/** Job storage. */
	store: JobStore;
	/** Job runner. */
	queue: JobQueue;
	/** Primary admin token clients must send as `Authorization: Bearer <token>`. */
	token: string;
	/** Optional per-user access tokens (`username -> token`). */
	users?: Record<string, string>;
	/** Browser origins allowed by CORS. */
	origins: string[];
	dev?: boolean;
	/** Server version reported by `/api/info`. */
	version: string;
	/** Configured MSA privacy posture reported by `/api/info`. */
	msaMode?: ServerMsaMode;
	/** Host of the configured alignment service, shown to users before they opt in. */
	msaHost?: string;
	/** Configured GPU device IDs reported by `/api/info`. */
	gpus?: string[];
	/** Installed local prediction engines reported by `/api/info`. */
	engines?: LocalEngine[];
	/** Status and updates for `/api/admin/*`, which only admins may call; without it those routes are not found. */
	admin?: AdminOptions;
	/** Biosecurity screening run before a job is queued or requeued. Without it every job is refused. */
	screening?: ScreeningPolicy;
	screeningInputs?: ServerInfo["screeningInputs"];
	checkPredictions?: () => Promise<boolean>;
	/** Log of refused jobs (metadata only), shown and toggled through the admin API. */
	audit?: AuditLog;
	/** Background screener woken when a job enters the `screening` status. */
	screener?: { wake(): void };
};

class HttpError extends Error {
	constructor(
		readonly status: number,
		message: string,
	) {
		super(message);
	}
}

async function readBody(request: Request): Promise<Record<string, unknown>> {
	const text = await request.text();
	if (Buffer.byteLength(text, "utf8") > MAX_BODY_BYTES) throw new HttpError(413, "request body is too large");
	try {
		const body = JSON.parse(text);
		if (body && typeof body === "object" && !Array.isArray(body)) return body;
	} catch {}
	throw new HttpError(400, "body must be a JSON object");
}

function json(status: number, body: unknown): Response {
	return new Response(body === undefined ? null : JSON.stringify(body), {
		status,
		headers: body === undefined ? {} : { "Content-Type": "application/json" },
	});
}

/**
 * Builds the fetch-style handler for the fold server's HTTP API.
 * @param options Storage, queue, token(s), allowed origins, and metadata.
 * @returns A function from request to response.
 */
export function createHandler(options: HandlerOptions): (request: Request) => Promise<Response> {
	const { store, queue, token, users, origins, version, msaMode, msaHost, gpus, engines, admin } = options;

	const instanceId = randomUUID();
	const consumed = new Map<string, number>();
	const background = options.screening?.background === true && !!options.screening.provider;

	function admit(
		identity: TokenIdentity & { ok: true },
		job: Pick<Job, "owner" | "ownerScope">,
		model: LocalEngine,
		alreadyQueued = false,
	) {
		const ticket = identity.ticket;
		if (model === "alphafold3" && (
			ticket?.commercial !== false || ticket.permit?.model !== model || job.ownerScope !== "clerk:" + ticket.org
		)) throw new HttpError(403, AF3_WARNING);
		if (ticket?.permit?.model && ticket.permit.model !== model) {
			throw new HttpError(403, "The job authorization is for another model.");
		}
		if (workDisabled()) {
			throw new HttpError(503, "New work is disabled.");
		}
		if (!alreadyQueued) {
			const problem = store.queueProblem(job.owner, job.ownerScope);
			if (problem) throw new HttpError(429, problem);
		}
		if (!ticket) return;
		const { permit, exp } = ticket;
		const now = Date.now();
		for (const [id, expiry] of consumed) {
			if (expiry <= now) consumed.delete(id);
		}
		if (!permit || permit.instance !== instanceId || exp * 1000 <= now || consumed.has(permit.id)) {
			throw new HttpError(403, "A fresh job authorization is required. Refresh the workbench and try again.");
		}
		consumed.set(permit.id, exp * 1000);
	}

	function checkScreenedJob(job: Job) {
		const current = store.get(job.id);
		if (!current || current.status !== job.status || current.updatedAt !== job.updatedAt || current.chains !== job.chains || current.model !== job.model) {
			throw new HttpError(409, "This job changed during screening. Refresh and try again.");
		}
	}

	function unwrap<T extends { ok: true }>(result: T | { ok: false; message: string }): T {
		if (!result.ok) throw new HttpError(400, result.message);
		return result;
	}

	async function screen(chains: Job["chains"], identity: TokenIdentity & { ok: true }, jobId?: string): Promise<NonNullable<Job["screening"]>> {
		const decision = await screenJob(
			{ kind: "fold", sequences: screeningSequences(chains), ...(identity.owner ? { requester: identity.owner } : {}) },
			options.screening ?? {},
		);
		if (!decision.allowed) {
			recordScreeningRefusal(options.audit, decision, {
				requester: identity.owner ?? identity.user,
				scope: identity.ticket ? `clerk:${identity.ticket.org}` : "local",
				jobId,
			});
			throw new HttpError(refusalStatus(decision), decision.reason);
		}
		return toScreeningClearance(decision);
	}

	function checkMsa(model: LocalEngine, options: Job["options"]) {
		if (options?.msaMode !== "server") return;
		const problem = serverMsaProblem(model, msaMode);
		if (problem) throw new HttpError(400, problem);
	}

	function requireEngine(model: LocalEngine) {
		if (engines && !engines.includes(model)) {
			throw new HttpError(
				400,
				`${MODEL_LABELS[model]} is not installed on this server. ${engineInstallHint(model)}`,
			);
		}
	}

	async function adminRoute(request: Request, path: string[], identity: TokenIdentity & { ok: true }): Promise<Response> {
		if (!admin) throw new HttpError(404, "not found");
		if (identity.role !== "admin") throw new HttpError(403, "only server admins can do this");
		const method = request.method;
		if (path.length === 1 && path[0] === "status" && method === "GET") {
			return json(200, { ...admin.status(), ...(options.audit ? { audit: options.audit.summary() } : {}) });
		}
		if (path.length === 1 && path[0] === "audit" && method === "POST" && options.audit) {
			const body = await readBody(request);
			if (typeof body.enabled !== "boolean") throw new HttpError(400, "enabled must be true or false");
			options.audit.setEnabled(body.enabled);
			return json(200, options.audit.summary());
		}
		try {
			if (path.length === 2 && path[0] === "update" && path[1] === "check" && method === "POST") {
				return json(200, await admin.checkUpdate());
			}
			if (path.length === 1 && path[0] === "update" && method === "POST") return json(202, await admin.update());
		} catch (error) {
			throw new HttpError(502, errorText(error));
		}
		throw new HttpError(404, "not found");
	}

	async function route(request: Request, path: string[], identity: TokenIdentity & { ok: true }): Promise<Response> {
		const method = request.method;
		if (path[0] === "admin") return adminRoute(request, path.slice(1), identity);
		if (path.length === 1 && path[0] === "info" && method === "GET") {
			const info: ServerInfo = {
				name: "fold-server",
				version,
				engine: engines?.[0] ?? "boltz2",
				...(engines ? { engines } : {}),
				...store.counts(),
				workers: queue.workerCount(),
				instanceId,
				allowAlphaFold3: identity.ticket?.commercial === false,
				screening: screeningMode(options.screening ?? {}),
				screeningInputs: options.screeningInputs,
				retentionDays: store.retentionDays,
				maxQueued: store.maxQueued,
				maxQueuedPerOwner: store.maxQueuedPerOwner,
				maxJobMinutes: queue.maxJobMinutes,
				...(gpus && gpus.length > 0 ? { gpus } : {}),
				...(msaMode ? { msaMode } : {}),
				...(msaMode === "local" && msaHost ? { msaHost } : {}),
				...(identity.owner ? { user: identity.user } : {}),
				role: identity.role,
			};
			return json(200, info);
		}
		if (path[0] !== "jobs") throw new HttpError(404, "not found");

		const ownerScope: Job["ownerScope"] = identity.ticket ? `clerk:${identity.ticket.org}` : "local";
		const canAccess = (job: Job) =>
			identity.role === "admin" || (!!identity.owner && job.owner === identity.owner && job.ownerScope === ownerScope);

		function findJob(id: string): Job {
			const job = store.get(id);
			if (!job || !canAccess(job)) throw new HttpError(404, "job not found");
			return job;
		}

		const submission = path.length === 1 && method === "POST";
		const edit = path.length === 2 && method === "PATCH";
		const retry = path.length === 3 && path[2] === "retry" && method === "POST";
		if ((submission || edit || retry) && options.checkPredictions && !(await options.checkPredictions())) {
			throw new HttpError(503, PREDICTIONS_PAUSED);
		}
		if (path.length === 1 && method === "GET") return json(200, { jobs: store.list().filter(canAccess) });
		if (submission) {
			const body = await readBody(request);
			const name = readName(body.name);
			if (name === null) throw new HttpError(400, "name must be 1 to 100 characters");
			const { chains } = unwrap(readChains(body.chains));
			const { model: jobModel } = unwrap(readModel(body.model));
			const modelProblem = validateChainsForModel(jobModel ?? "boltz2", chains);
			if (modelProblem) throw new HttpError(400, modelProblem);
			requireEngine(jobModel ?? "boltz2");
			const { options: jobOptions } = unwrap(readOptions(body.options));
			checkMsa(jobModel ?? "boltz2", jobOptions);
			const { constraints } = unwrap(readConstraints(body.constraints));
			const { templates } = unwrap(readTemplates(body.templates));

			const ownership = identity.owner
				? { owner: identity.owner, ownerScope, ...(identity.ticket ? { ownerName: identity.ticket.name } : {}) }
				: {};
			const screening = background ? undefined : await screen(chains, identity);
			admit(identity, ownership, jobModel ?? "boltz2");
			const job = store.create(name, chains, {
				...(screening ? { screening } : { status: "screening" as const }),
				...(jobModel ? { model: jobModel } : {}),
				options: jobOptions,
				constraints,
				templates,
				...ownership,
				...(jobModel === "alphafold3" ? { af3Approval: ownerScope } : {}),
			});
			queue.wake();
			options.screener?.wake();
			return json(201, findJob(job.id));
		}

		const id = path[1];
		if (path.length === 2 && method === "GET") return json(200, findJob(id));
		if (edit) {
			findJob(id);
			const body = await readBody(request);
			const patch: JobPatch = {};
			if (body.name !== undefined) {
				const name = readName(body.name);
				if (name === null) throw new HttpError(400, "name must be 1 to 100 characters");
				patch.name = name;
			}
			if (body.chains !== undefined) patch.chains = unwrap(readChains(body.chains)).chains;
			if (body.model !== undefined) patch.model = unwrap(readModel(body.model)).model;
			if (body.options !== undefined) patch.options = unwrap(readOptions(body.options)).options;
			if (body.constraints !== undefined) patch.constraints = unwrap(readConstraints(body.constraints)).constraints;
			if (body.templates !== undefined) patch.templates = unwrap(readTemplates(body.templates)).templates;
			const job = findJob(id);
			if (job.status === "done") throw new HttpError(409, "this job has already been predicted");
			const nextModel = patch.model ?? job.model ?? "boltz2";
			checkMsa(nextModel, patch.options ?? job.options);
			const nextChains = patch.chains ?? job.chains;
			const modelProblem = validateChainsForModel(nextModel, nextChains);
			if (modelProblem) throw new HttpError(400, modelProblem);
			if (patch.model !== undefined) requireEngine(patch.model);
			const inputsChanged =
				patch.chains !== undefined ||
				patch.model !== undefined ||
				patch.options !== undefined ||
				patch.constraints !== undefined ||
				patch.templates !== undefined;
			const requeue = job.status !== "queued" && job.status !== "screening" && (inputsChanged || job.status === "failed" || job.status === "cancelled");
			const rescreen = inputsChanged || requeue || (job.status === "queued" && !job.screening);
			if (rescreen && background) patch.screening = undefined;
			else if (rescreen) {
				patch.screening = await screen(nextChains, identity, job.id);
				checkScreenedJob(job);
			}
			const nextStatus = rescreen && background ? "screening" : "queued";
			admit(identity, job, nextModel, !requeue);
			patch.af3Approval = nextModel === "alphafold3" ? job.ownerScope : undefined;
			if (requeue) {
				store.reserveRequeue(id);
				try {
					while (queue.isRunning(id)) await queue.stop(id);
					const current = findJob(id);
					if ((!patch.chains && current.chains !== job.chains) || current.model !== job.model) throw new HttpError(409, "Job inputs changed. Refresh and try again.");
					if (current.status === "done") throw new HttpError(409, "this job has already been predicted");
					store.update(id, {
						...patch,
						status: nextStatus,
						startedAt: undefined,
						finishedAt: undefined,
						error: undefined,
						progress: undefined,
					});
				} finally {
					store.releaseRequeue(id);
				}
			} else {
				store.update(id, rescreen ? { ...patch, status: nextStatus } : patch);
			}
			queue.wake();
			options.screener?.wake();
			return json(200, findJob(id));
		}
		if (path.length === 2 && method === "DELETE") {
			findJob(id);
			while (queue.isRunning(id)) await queue.stop(id);
			store.delete(id);
			queue.wake();
			return json(204, undefined);
		}
		if (path.length === 3 && path[2] === "cancel" && method === "POST") {
			const job = findJob(id);
			if (job.status === "done") throw new HttpError(409, "this job has already been predicted");
			while (queue.isRunning(id)) await queue.stop(id);
			const current = findJob(id);
			if (current.status === "done") throw new HttpError(409, "this job has already been predicted");
			store.update(id, {
				status: "cancelled",
				finishedAt: new Date().toISOString(),
				progress: undefined,
			});
			queue.wake();
			return json(200, findJob(id));
		}
		if (retry) {
			const job = findJob(id);
			if (job.status === "done") throw new HttpError(409, "this job has already been predicted");
			if (job.status === "running" || job.status === "queued" || job.status === "screening") return json(200, job);
			if (queue.isRunning(id)) throw new HttpError(409, "the previous attempt is stopping");
			checkMsa(job.model ?? "boltz2", job.options);
			const screening = background ? undefined : await screen(job.chains, identity, job.id);
			if (!background) checkScreenedJob(job);
			admit(identity, job, job.model ?? "boltz2");
			store.update(id, {
				screening,
				af3Approval: job.model === "alphafold3" ? job.ownerScope : undefined,
				status: background ? "screening" : "queued",
				startedAt: undefined,
				finishedAt: undefined,
				error: undefined,
				progress: undefined,
			});
			queue.wake();
			options.screener?.wake();
			return json(200, findJob(id));
		}
		if (path.length === 3 && path[2] === "structure" && method === "GET") {
			const job = findJob(id);
			const bundle = job.status === "done" ? store.readBundle(id) : undefined;
			if (bundle === undefined) throw new HttpError(409, "this job has not been predicted yet");
			return json(200, bundle);
		}
		if (path.length === 3 && path[2] === "archive" && method === "GET") {
			const job = findJob(id);
			const bundle = job.status === "done" ? store.readBundle(id) : undefined;
			if (bundle === undefined) throw new HttpError(409, "this job has not been predicted yet");
			const { zip, safeName } = buildJobArchive(job, bundle);
			return new Response(new Uint8Array(zip), {
				status: 200,
				headers: {
					"Content-Type": "application/zip",
					"Content-Disposition": `attachment; filename="${safeName}.zip"`,
				},
			});
		}
		throw new HttpError(path.length <= 3 ? 405 : 404, "not found");
	}

	return async (request) => {
		const origin = request.headers.get("Origin");
		const allowed = origin === "http://localhost:3000" ? options.dev === true : origin !== null && origins.includes(origin);
		const cors: Record<string, string> =
			allowed && origin
				? {
						"Access-Control-Allow-Origin": origin,
						"Access-Control-Allow-Methods": "GET, POST, PATCH, DELETE, OPTIONS",
						"Access-Control-Allow-Headers": "Authorization, Content-Type",
						"Access-Control-Max-Age": "600",
						Vary: "Origin",
					}
				: { Vary: "Origin" };
		const withCors = (response: Response) => {
			response.headers.set("Cache-Control", "private, no-store");
			for (const [key, value] of Object.entries(cors)) response.headers.set(key, value);
			return response;
		};

		if (request.method === "OPTIONS") {
			const response = new Response(null, { status: 204 });
			if (allowed && request.headers.get("Access-Control-Request-Private-Network") === "true") {
				response.headers.set("Access-Control-Allow-Private-Network", "true");
			}
			return withCors(response);
		}

		const url = new URL(request.url);
		const path = url.pathname.split("/").filter(Boolean);
		if (path.length === 0) {
			return withCors(
				new Response("fold-server is running. Add its link to your organization in Protein Fold Predictor's settings.\n", {
					headers: { "Content-Type": "text/plain" },
				}),
			);
		}
		if (path[0] !== "api") return withCors(json(404, { error: "not found" }));

		const auth = request.headers.get("Authorization") ?? "";
		const given = auth.startsWith("Bearer ") ? auth.slice(7) : "";
		const identity = resolveToken(given, token, users);
		if (!identity.ok) return withCors(json(401, { error: "missing or wrong token" }));

		try {
			return withCors(await route(request, path.slice(1), identity));
		} catch (error) {
			if (error instanceof HttpError) return withCors(json(error.status, { error: error.message }));
			console.error("Unexpected fold-server request failure.");
			return withCors(json(500, { error: "internal error" }));
		}
	};
}
