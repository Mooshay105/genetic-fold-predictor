import { MIN_SEQUENCE_LENGTH, VALID_CCD, VALID_RESIDUES, moleculeName } from "./chains";
import { LOCAL_ENGINES, LocalEngine, isLocalEngine } from "./models";
import {
	ConfidenceMetrics,
	Constraint,
	CustomMsa,
	JobProgress,
	LigandFormat,
	MoleculeType,
	MsaMode,
	PredictionInput,
	PredictionOptions,
	ResidueModification,
	RunProvenance,
	StructureModel,
	TemplateInput,
} from "./types";

/** Longest job name the fold server stores. */
export const MAX_JOB_NAME_LENGTH = 100;

/** Most chains (including stoichiometry copies) the fold server accepts in one job. */
export const MAX_JOB_CHAINS = 52;

/** Maximum length of a SMILES string accepted by fold-server. */
export const MAX_LIGAND_LENGTH = 1024;

/** Maximum templates per job. */
export const MAX_TEMPLATES = 8;

/** Maximum constraints per job. */
export const MAX_CONSTRAINTS = 32;

/** One chain/entity in a fold server job. */
export type JobChain = {
	/** Chain ID, `A` onwards. */
	id: string;
	/** Molecule type. */
	type: MoleculeType;
	/** Cleaned one-letter sequence, or SMILES/CCD string when `type === "ligand"`. */
	sequence: string;
	/** Number of identical copies (stoichiometry, default 1). */
	copies?: number;
	/** Whether the polymer is cyclic (Boltz-2). */
	cyclic?: boolean;
	/** Format of `sequence` when `type === "ligand"`. */
	ligandFormat?: LigandFormat;
	/** Request Boltz-2 binding affinity prediction for this ligand. */
	predictAffinity?: boolean;
	/** Modified residues / PTMs. */
	modifications?: ResidueModification[];
	/** Optional custom uploaded MSA for this protein chain. */
	customMsa?: CustomMsa;
};

/** Where a job is in its life. */
export type JobStatus = "screening" | "queued" | "running" | "done" | "failed" | "cancelled";

/** Compact metrics cached on a completed job so listings and CSV exports don't need to read full structures. */
export type JobSummary = {
	meanPlddt?: number;
	ptm?: number;
	iptm?: number;
	ligandIptm?: number;
	confidenceScore?: number;
	affinityPred?: number;
	binderProb?: number;
	modelCount?: number;
};

/** A prediction job held by a fold server. */
/** Record of the biosecurity screen that cleared a job. */
export type JobScreening = {
	/** Provider that cleared the job. Legacy records may lack a valid clearance. */
	provider: string;
	/** The provider's reference for the check. */
	reference?: string;
	/** Optional note recorded with the clearance, such as chains too short to screen. */
	note?: string;
	/** When it was screened, as an ISO timestamp. */
	at: string;
};

export type Job = {
	/** Random job ID. */
	id: string;
	/** Name the user gave the job, used for downloads. */
	name: string;
	/** Current status. */
	status: JobStatus;
	/** Local prediction engine for this job (defaults to `boltz2`). */
	model?: LocalEngine;
	/** Chains/entities to fold together. */
	chains: JobChain[];
	/** Inference options for this job. */
	options?: PredictionOptions;
	/** Pocket/covalent constraints for this job. */
	constraints?: Constraint[];
	/** Structural templates attached to this job. */
	templates?: TemplateInput[];
	/** Clerk subject or local username. Legacy records may contain a display name. */
	owner?: string;
	/** Identity namespace. Records without one are visible only to admins. */
	ownerScope?: "local" | `clerk:${string}`;
	/** Display label only. Never used for authorization. */
	ownerName?: string;
	/** Organization scope authorized at admission for an AlphaFold 3 job. */
	af3Approval?: string;
	/** Biosecurity screening that cleared the job before it was queued. Missing on jobs from servers without screening. */
	screening?: JobScreening;
	/** Live execution progress while running. */
	progress?: JobProgress;
	/** Compact metrics summary once finished. */
	summary?: JobSummary;
	/** When the job was created, as an ISO timestamp. */
	createdAt: string;
	/** When the job was last edited or changed status, as an ISO timestamp. */
	updatedAt: string;
	/** When the current or last run started. */
	startedAt?: string;
	/** When the last run finished. */
	finishedAt?: string;
	/** Why the last run failed. */
	error?: string;
	/** Number of jobs ahead of a queued job, counting running ones. */
	position?: number;
};

/** Body of a request that creates a job. */
export type CreateJobRequest = {
	/** Job name. */
	name: string;
	/** Chains to fold. */
	chains: JobChain[];
	/** Optional local engine to run (defaults to `boltz2`). */
	model?: LocalEngine;
	/** Optional inference parameters. */
	options?: PredictionOptions;
	/** Optional pocket/bond constraints. */
	constraints?: Constraint[];
	/** Optional structural templates. */
	templates?: TemplateInput[];
};

/** Body of a request that edits a job. Editing a running, failed, or cancelled job puts it back in the queue. */
export type UpdateJobRequest = {
	/** New job name. */
	name?: string;
	/** New chains. */
	chains?: JobChain[];
	/** New local engine. */
	model?: LocalEngine;
	/** New options. */
	options?: PredictionOptions;
	/** New constraints. */
	constraints?: Constraint[];
	/** New templates. */
	templates?: TemplateInput[];
};

/** MSA privacy posture reported by a fold server. */
export type ServerMsaMode = "none" | "local" | "public-colabfold";

/**
 * Reports an input type the server cannot screen.
 * @param supported Input types advertised by the server, absent on older builds.
 * @param chains Chains selected for the job.
 * @returns A compatibility warning or null when no incompatibility is known.
 */
export function screeningInputProblem(
	supported: ServerInfo["screeningInputs"],
	chains: readonly { type: MoleculeType }[],
): string | null {
	if (supported === undefined) return null;
	if (!Array.isArray(supported)) return "This fold-server reported invalid screening capabilities.";
	const unsupported = chains.find(({ type }) => type !== "ligand" && !supported.includes(type));
	return unsupported ? "This fold-server version cannot screen " + moleculeName(unsupported.type) + " chains." : null;
}

/** What `GET /api/info` returns. */
export type ServerInfo = {
	/** Always `fold-server`. */
	name: "fold-server";
	/** Server version. */
	version: string;
	/** Primary prediction engine the server runs. */
	engine: LocalEngine;
	/** All local engines detected as available on this server. */
	engines?: LocalEngine[];
	/** Number of jobs waiting. */
	queued: number;
	/** Number of jobs running. */
	running: number;
	/** Configured worker concurrency (e.g. number of GPUs). */
	workers?: number;
	/** Random identifier for the running process that consumes job permits. */
	instanceId?: string;
	retentionDays?: number;
	/** Current servers report `provider` or `required`. Older servers may omit the field or report `unscreened`. */
	screening?: "provider" | "unscreened" | "required";
	/** Input types the server build understands. This does not indicate provider availability or clearance. */
	screeningInputs?: readonly Exclude<MoleculeType, "ligand">[];
	/** Whether this connection carries an explicit non-commercial classification. */
	allowAlphaFold3?: boolean;
	maxJobMinutes?: number;
	maxQueuedPerOwner?: number;
	maxQueued?: number;
	/** Configured GPU device IDs, if any. */
	gpus?: string[];
	/** Server-side MSA privacy posture. */
	msaMode?: ServerMsaMode;
	/** Host of the alignment service that receives sequences of jobs that opt in. Older servers leave it out. */
	msaHost?: string;
	/** Name of the caller, for per-user tokens and organization tickets. */
	user?: string;
	/** Whether the caller can manage the server (`admin`) or only use it (`user`). Older servers leave it out. */
	role?: "admin" | "user";
};

/** What `GET /api/jobs/:id/structure` returns. */
export type JobStructure = {
	/** Top-ranked coordinate file contents. */
	text: string;
	/** File format. */
	format: "cif" | "pdb";
	/** All ranked models when multiple diffusion samples were generated. */
	models?: StructureModel[];
	/** Confidence metrics for the top-ranked model. */
	confidence?: ConfidenceMetrics;
	/** Exact Boltz-2 YAML input used for reproducibility. */
	yaml?: string;
	/** Reproducibility provenance metadata. */
	provenance?: RunProvenance;
};

/** A saved link to a fold server. */
export type ServerConnection = {
	/** Base URL, without a trailing slash or token. */
	url: string;
	/** Access token the server printed. */
	token: string;
};

/** Result of reading a pasted server link. */
export type ParsedLink =
	| { ok: true; connection: ServerConnection; name?: string }
	| { ok: false; message: string };

const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * Reads the link `fold-server start` prints, such as
 * `http://localhost:8765/#token=abc&name=Lab%20GPU` (or `?token=abc`), into a base URL and token.
 * @param text The pasted link.
 * @returns The connection, plus the server's display name when the link has one, or why the link cannot be used.
 */
export function parseServerLink(text: string): ParsedLink {
	let url: URL;
	try {
		url = new URL(text.trim());
	} catch {
		return { ok: false, message: "That is not a valid link." };
	}
	if (url.protocol !== "http:" && url.protocol !== "https:") {
		return { ok: false, message: "The link must start with http:// or https://." };
	}
	if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname)) {
		return {
			ok: false,
			message: "Browsers block plain http:// servers other than localhost. Put the server behind an https:// tunnel.",
		};
	}
	const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
	const token = hash.get("token") || url.searchParams.get("token") || "";
	if (token === "") {
		return { ok: false, message: "The link has no token. Copy the whole link the server printed." };
	}
	const path = url.pathname.replace(/\/+$/, "");
	const name = (hash.get("name") ?? "").trim();
	return { ok: true, connection: { url: `${url.origin}${path}`, token }, ...(name ? { name } : {}) };
}

/**
 * Builds the link a fold server prints for users to paste into the site.
 * @param base The server's base URL.
 * @param token The access token.
 * @param name Optional display name the site fills in when the link is added.
 * @returns The link.
 */
export function serverLink(base: string, token: string, name?: string): string {
	const named = name?.trim() ? `&name=${encodeURIComponent(name.trim())}` : "";
	return `${base.replace(/\/+$/, "")}/#token=${encodeURIComponent(token)}${named}`;
}

function readModifications(value: unknown, chainId: string, seqLen: number): { ok: true; mods?: ResidueModification[] } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	if (!Array.isArray(value)) return { ok: false, message: `chain ${chainId} modifications must be an array` };
	const mods: ResidueModification[] = [];
	for (const item of value) {
		const { position, ccd } = (item ?? {}) as Record<string, unknown>;
		if (typeof position !== "number" || !Number.isInteger(position) || position < 1 || position > seqLen) {
			return { ok: false, message: `chain ${chainId} modification position must be 1..${seqLen}` };
		}
		if (typeof ccd !== "string" || !VALID_CCD.test(ccd.toUpperCase())) {
			return { ok: false, message: `chain ${chainId} modification CCD code must be 1 to 5 letters/digits` };
		}
		mods.push({ position, ccd: ccd.toUpperCase() });
	}
	return { ok: true, mods: mods.length > 0 ? mods : undefined };
}

function readCustomMsa(value: unknown, chainId: string): { ok: true; msa?: CustomMsa } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { ok: false, message: `chain ${chainId} customMsa must be an object` };
	}
	const { format, content, name } = value as Record<string, unknown>;
	if (format !== "a3m" && format !== "csv") {
		return { ok: false, message: `chain ${chainId} customMsa format must be a3m or csv` };
	}
	if (typeof content !== "string" || content.trim() === "") {
		return { ok: false, message: `chain ${chainId} customMsa content must be non-empty` };
	}
	return {
		ok: true,
		msa: {
			format,
			content,
			...(typeof name === "string" && name.trim() ? { name: name.trim().slice(0, 120) } : {}),
		},
	};
}

/**
 * Validates untrusted chains from a request body.
 * @param value The parsed `chains` field.
 * @returns The chains, or a message saying what is wrong.
 */
export function readChains(value: unknown): { ok: true; chains: JobChain[] } | { ok: false; message: string } {
	if (!Array.isArray(value) || value.length === 0) {
		return { ok: false, message: "chains must be a non-empty array" };
	}
	if (value.length > MAX_JOB_CHAINS) {
		return { ok: false, message: `at most ${MAX_JOB_CHAINS} chains are allowed` };
	}
	const chains: JobChain[] = [];
	const ids = new Set<string>();
	let totalCopies = 0;

	for (const item of value) {
		const {
			id,
			type,
			sequence,
			copies,
			cyclic,
			ligandFormat,
			predictAffinity,
			modifications,
			customMsa,
		} = (item ?? {}) as Record<string, unknown>;

		if (typeof id !== "string" || !/^[A-Za-z]$/.test(id) || ids.has(id)) {
			return { ok: false, message: "each chain needs a unique one-letter id" };
		}
		if (type !== "protein" && type !== "dna" && type !== "rna" && type !== "ligand") {
			return { ok: false, message: `chain ${id} must be protein, dna, rna or ligand` };
		}

		let parsedCopies: number | undefined;
		if (copies !== undefined) {
			if (typeof copies !== "number" || !Number.isInteger(copies) || copies < 1 || copies > MAX_JOB_CHAINS) {
				return { ok: false, message: `chain ${id} copies must be an integer from 1 to ${MAX_JOB_CHAINS}` };
			}
			if (copies > 1) parsedCopies = copies;
		}
		totalCopies += parsedCopies ?? 1;
		if (totalCopies > MAX_JOB_CHAINS) {
			return { ok: false, message: `at most ${MAX_JOB_CHAINS} total chain copies are allowed` };
		}

		if (type === "ligand") {
			const fmt: LigandFormat = ligandFormat === "ccd" ? "ccd" : "smiles";
			if (ligandFormat !== undefined && ligandFormat !== "smiles" && ligandFormat !== "ccd") {
				return { ok: false, message: `ligand ${id} format must be smiles or ccd` };
			}
			if (typeof sequence !== "string" || sequence.trim() === "" || sequence.length > MAX_LIGAND_LENGTH) {
				return { ok: false, message: `ligand ${id} needs a non-empty ${fmt.toUpperCase()} string` };
			}
			if (fmt === "ccd" && !VALID_CCD.test(sequence)) {
				return { ok: false, message: `ligand ${id} CCD code must be 1 to 5 uppercase letters/digits` };
			}
			if (fmt === "smiles" && !VALID_RESIDUES.ligand.test(sequence)) {
				return { ok: false, message: `ligand ${id} SMILES contains invalid characters` };
			}
			ids.add(id);
			chains.push({
				id,
				type,
				sequence,
				ligandFormat: fmt,
				...(parsedCopies ? { copies: parsedCopies } : {}),
				...(predictAffinity === true ? { predictAffinity: true } : {}),
			});
			continue;
		}

		if (typeof sequence !== "string" || sequence.length < MIN_SEQUENCE_LENGTH) {
			return { ok: false, message: `chain ${id} needs at least ${MIN_SEQUENCE_LENGTH} letters` };
		}
		if (!VALID_RESIDUES[type].test(sequence)) {
			return { ok: false, message: `chain ${id} has letters that are not valid ${type}` };
		}

		const parsedMods = readModifications(modifications, id, sequence.length);
		if (!parsedMods.ok) return parsedMods;
		const parsedMsa = type === "protein" ? readCustomMsa(customMsa, id) : { ok: true as const, msa: undefined };
		if (!parsedMsa.ok) return parsedMsa;

		ids.add(id);
		chains.push({
			id,
			type,
			sequence,
			...(parsedCopies ? { copies: parsedCopies } : {}),
			...(cyclic === true ? { cyclic: true } : {}),
			...(parsedMods.mods ? { modifications: parsedMods.mods } : {}),
			...(parsedMsa.msa ? { customMsa: parsedMsa.msa } : {}),
		});
	}
	return { ok: true, chains };
}

/**
 * Converts workbench chain inputs into fold-server job chains, omitting default/empty fields.
 * @param inputs Chains from the workbench or batch dialog.
 * @returns Normalized job chains ready for submission.
 */
export function toJobChains(inputs: readonly PredictionInput[]): JobChain[] {
	return inputs.map((input) => ({
		id: input.id,
		type: input.type,
		sequence: input.sequence,
		...(input.copies && input.copies > 1 ? { copies: input.copies } : {}),
		...(input.cyclic ? { cyclic: true } : {}),
		...(input.type === "ligand" ? { ligandFormat: input.ligandFormat ?? "smiles" } : {}),
		...(input.type === "ligand" && input.predictAffinity ? { predictAffinity: true } : {}),
		...(input.modifications && input.modifications.length > 0 ? { modifications: input.modifications } : {}),
		...(input.customMsa ? { customMsa: input.customMsa } : {}),
	}));
}

/**
 * Validates one numeric option field within an inclusive range.
 */
function readOptionNumber(
	raw: Record<string, unknown>,
	key: string,
	min: number,
	max: number,
	integer: boolean,
): { ok: true; value?: number } | { ok: false; message: string } {
	const value = raw[key];
	if (value === undefined) return { ok: true };
	const valid = typeof value === "number" && (integer ? Number.isInteger(value) : Number.isFinite(value)) && value >= min && value <= max;
	if (!valid) {
		const maxText = integer ? String(max) : max.toFixed(1);
		return { ok: false, message: `${key} must be ${integer ? "an integer" : "a number"} from ${min} to ${maxText}` };
	}
	return { ok: true, value };
}

/**
 * Validates optional inference hyperparameters.
 */
export function readOptions(value: unknown): { ok: true; options?: PredictionOptions } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return { ok: false, message: "options must be an object" };
	}
	const raw = value as Record<string, unknown>;
	const options: PredictionOptions = {};

	const numericFields: [keyof Pick<PredictionOptions, "recyclingSteps" | "samplingSteps" | "diffusionSamples" | "stepScale" | "seed">, number, number, boolean][] = [
		["recyclingSteps", 1, 10, true],
		["samplingSteps", 10, 500, true],
		["diffusionSamples", 1, 10, true],
		["stepScale", 0.5, 3.0, false],
		["seed", 0, 2_147_483_647, true],
	];
	for (const [key, min, max, integer] of numericFields) {
		const checked = readOptionNumber(raw, key, min, max, integer);
		if (!checked.ok) return checked;
		if (checked.value !== undefined) options[key] = checked.value;
	}
	if (raw.usePotentials !== undefined) {
		if (typeof raw.usePotentials !== "boolean") return { ok: false, message: "usePotentials must be a boolean" };
		options.usePotentials = raw.usePotentials;
	}
	if (raw.msaMode !== undefined) {
		if (raw.msaMode !== "single" && raw.msaMode !== "server") {
			return { ok: false, message: "msaMode must be single or server" };
		}
		options.msaMode = raw.msaMode;
	}
	if (raw.outputFormat !== undefined) {
		if (raw.outputFormat !== "mmcif" && raw.outputFormat !== "pdb") {
			return { ok: false, message: "outputFormat must be mmcif or pdb" };
		}
		options.outputFormat = raw.outputFormat;
	}

	return { ok: true, options: Object.keys(options).length > 0 ? options : undefined };
}

/**
 * Validates optional Boltz-2 pocket and covalent bond constraints.
 */
export function readConstraints(value: unknown): { ok: true; constraints?: Constraint[] } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	if (!Array.isArray(value)) return { ok: false, message: "constraints must be an array" };
	if (value.length > MAX_CONSTRAINTS) return { ok: false, message: `at most ${MAX_CONSTRAINTS} constraints are allowed` };
	const out: Constraint[] = [];
	for (const item of value) {
		const raw = (item ?? {}) as Record<string, unknown>;
		if (raw.type === "pocket") {
			if (typeof raw.binder !== "string" || !/^[A-Za-z]$/.test(raw.binder)) {
				return { ok: false, message: "pocket constraint needs a single-letter binder chain id" };
			}
			if (!Array.isArray(raw.contacts) || raw.contacts.length === 0) {
				return { ok: false, message: "pocket constraint needs at least one contact" };
			}
			const contacts: [string, number][] = [];
			for (const pair of raw.contacts) {
				if (!Array.isArray(pair) || pair.length !== 2 || typeof pair[0] !== "string" || !/^[A-Za-z]$/.test(pair[0]) || typeof pair[1] !== "number" || !Number.isInteger(pair[1]) || pair[1] < 1) {
					return { ok: false, message: "each pocket contact must be [chainId, positiveResidueIndex]" };
				}
				contacts.push([pair[0], pair[1]]);
			}
			const maxDistance = typeof raw.maxDistance === "number" && raw.maxDistance > 0 && raw.maxDistance <= 50 ? raw.maxDistance : undefined;
			out.push({
				type: "pocket",
				binder: raw.binder,
				contacts,
				...(maxDistance !== undefined ? { maxDistance } : {}),
				...(raw.force === true ? { force: true } : {}),
			});
		} else if (raw.type === "bond") {
			const validAtom = (a: unknown): a is [string, number, string] =>
				Array.isArray(a) &&
				a.length === 3 &&
				typeof a[0] === "string" &&
				/^[A-Za-z]$/.test(a[0]) &&
				typeof a[1] === "number" &&
				Number.isInteger(a[1]) &&
				a[1] >= 1 &&
				typeof a[2] === "string" &&
				/^[A-Za-z0-9']{1,6}$/.test(a[2]);
			if (!validAtom(raw.atom1) || !validAtom(raw.atom2)) {
				return { ok: false, message: "bond constraint atoms must be [chainId, residueIndex, atomName]" };
			}
			out.push({ type: "bond", atom1: raw.atom1, atom2: raw.atom2 });
		} else {
			return { ok: false, message: "constraint type must be pocket or bond" };
		}
	}
	return { ok: true, constraints: out.length > 0 ? out : undefined };
}

/**
 * Validates optional structural templates.
 */
export function readTemplates(value: unknown): { ok: true; templates?: TemplateInput[] } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	if (!Array.isArray(value)) return { ok: false, message: "templates must be an array" };
	if (value.length > MAX_TEMPLATES) return { ok: false, message: `at most ${MAX_TEMPLATES} templates are allowed` };
	const out: TemplateInput[] = [];
	for (const item of value) {
		const raw = (item ?? {}) as Record<string, unknown>;
		if (typeof raw.name !== "string" || raw.name.trim() === "") {
			return { ok: false, message: "template needs a non-empty name" };
		}
		if (raw.format !== "cif" && raw.format !== "pdb") {
			return { ok: false, message: "template format must be cif or pdb" };
		}
		if (typeof raw.text !== "string" || raw.text.trim() === "") {
			return { ok: false, message: "template text must be non-empty" };
		}
		const chainId = typeof raw.chainId === "string" && /^[A-Za-z]$/.test(raw.chainId) ? raw.chainId : undefined;
		out.push({
			name: raw.name.trim().slice(0, 120),
			format: raw.format,
			text: raw.text,
			...(chainId ? { chainId } : {}),
		});
	}
	return { ok: true, templates: out.length > 0 ? out : undefined };
}

/**
 * Checks whether the adapter can restrict remote MSA requests to the configured destination.
 * @param model Engine selected for the job.
 * @param mode MSA policy reported by the connected server, absent on older releases.
 * @returns A reason to disable server MSA, or null when available.
 */
export function serverMsaProblem(model: LocalEngine, mode?: ServerMsaMode): string | null {
	if (mode === "none") return "Server MSA is disabled by the fold-server admin.";
	if (mode === "public-colabfold") return "Server MSA is disabled because this fold-server uses public ColabFold.";
	if (mode !== "local") return "Server MSA is disabled until the fold-server reports a configured MSA endpoint.";
	if (model !== "boltz1" && model !== "boltz2" && model !== "chai1") {
		return "Server MSA is unavailable for this model because its adapter cannot enforce the configured URL.";
	}
	return null;
}

/**
 * Applies the admin policy to a job's alignment choice. External alignment is opt-in:
 * a job without an explicit `server` choice, including legacy jobs, never uses it.
 * @param mode Job preference, if present.
 * @param enabled Whether the admin enabled a configured endpoint.
 * @param model Selected engine, defaulting to the legacy Boltz-2 engine.
 * @returns Whether this job may use the configured endpoint.
 */
export function wantsMsaServer(mode: MsaMode | undefined, enabled: boolean, model: LocalEngine = "boltz2"): boolean {
	return mode === "server" && !serverMsaProblem(model, enabled ? "local" : "none");
}

/**
 * Reduces a configured alignment endpoint to the host shown to users before they opt in.
 * @param url The admin's MSA server URL.
 * @returns The host (with port when not default), or undefined when the URL is missing or invalid.
 */
export function msaHost(url: string | undefined): string | undefined {
	if (!url) return undefined;
	try {
		const host = new URL(url).host;
		return host || undefined;
	} catch {
		return undefined;
	}
}

/**
 * Guards submissions against changed server settings and retired preferences.
 * @param options Workbench settings.
 * @param model Target engine.
 * @param mode MSA policy of the connected server.
 * @returns Explicit settings safe to send to old and current servers.
 */
export function toServerOptions(options: PredictionOptions, model: LocalEngine, mode?: ServerMsaMode): PredictionOptions {
	if (options.msaMode === "server") {
		const problem = serverMsaProblem(model, mode);
		if (problem) throw new Error(problem + " Select single sequence in Inference.");
		return options;
	}
	return options.msaMode === "single" ? options : { ...options, msaMode: "single" };
}

/**
 * Validates an optional local engine name from a job request.
 * @param value The parsed `model` field.
 * @returns The validated engine (undefined when omitted), or an error message.
 */
export function readModel(value: unknown): { ok: true; model?: LocalEngine } | { ok: false; message: string } {
	if (value === undefined) return { ok: true };
	if (isLocalEngine(value)) return { ok: true, model: value };
	return { ok: false, message: `model must be one of ${LOCAL_ENGINES.join(", ")}` };
}

/**
 * Validates an untrusted job name.
 * @param value The parsed `name` field.
 * @returns The trimmed name, or null when it is not a usable name.
 */
export function readName(value: unknown): string | null {
	if (typeof value !== "string") return null;
	const name = value.trim();
	if (name === "" || name.length > MAX_JOB_NAME_LENGTH) return null;
	return name;
}

/** Where the fold server's setup guide lives. */
export const SERVER_GUIDE_URL = "https://github.com/Mooshay105/protein-fold-predictor/tree/main/server#readme";

/**
 * Describes a job's status for display, such as "Queued, #2 in line" or "Predicting (40%)".
 * @param job The job.
 * @returns A short status line.
 */
export function describeJob(job: Job): string {
	if (job.status === "screening") return "Biosecurity screening...";
	if (job.status === "queued") {
		const place = (job.position ?? 0) + 1;
		return place === 1 ? "Queued, next up" : `Queued, #${place} in line`;
	}
	if (job.status === "running") {
		if (job.progress) {
			const stageLabels: Record<JobProgress["stage"], string> = {
				queued: "Starting",
				msa: "Building MSA",
				processing: "Processing",
				predicting: "Predicting",
				writing: "Writing output",
			};
			const label = stageLabels[job.progress.stage] ?? "Predicting";
			return job.progress.percent !== undefined ? `${label} (${job.progress.percent}%)` : `${label}...`;
		}
		return "Predicting...";
	}
	if (job.status === "done") return "Done";
	if (job.status === "cancelled") return "Cancelled";
	return "Failed";
}

/**
 * Counts the polymer residues in a job (accounting for stoichiometry copies; ligands count as 0 residues).
 * @param job The job.
 * @returns The total polymer residue length of its chains.
 */
export function jobResidues(job: Job): number {
	return job.chains.reduce(
		(sum, chain) => sum + (chain.type === "ligand" ? 0 : chain.sequence.length * Math.max(1, chain.copies ?? 1)),
		0,
	);
}
