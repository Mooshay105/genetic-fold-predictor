/** What a screened job will do with its sequences. */
export type ScreeningKind = "fold" | "design";

/** One sequence sent for screening. Ligands are not sent: they carry SMILES or CCD codes, not biological sequences. */
export type ScreeningSequence = {
	/** Chain ID within the job. */
	id: string;
	/** Molecule type. */
	type: "protein" | "dna" | "rna";
	/** The residues, as one-letter codes. */
	sequence: string;
};

/** Everything a screening provider is given about a job before it is queued. */
export type ScreeningRequest = {
	/** Whether the job folds structures or designs new sequences. */
	kind: ScreeningKind;
	/** The job's protein, DNA and RNA sequences. */
	sequences: ScreeningSequence[];
	/** Opaque ID of who asked, such as a Clerk user ID, for the provider's audit log. */
	requester?: string;
};

/** A screening outcome. A job is queued only when `allowed` is true. */
export type ScreeningDecision =
	| {
			allowed: true;
			/** Provider that cleared the job, or `unscreened` when the operator turned screening off. */
			provider: string;
			/** The provider's reference for this check, kept with the job for audits. */
			reference?: string;
	  }
	| {
			allowed: false;
			/** Message shown to the person who submitted the job. */
			reason: string;
			/** Provider that refused the job, when one answered. */
			provider?: string;
			/** True when the provider failed or gave no usable answer, so the job was not judged (HTTP 503, not 403). */
			unavailable?: true;
	  };

/** A biosecurity screening service. No provider is built in; see `docs/biosecurity-screening.md`. */
export type ScreeningProvider = {
	/** Short name recorded with each decision. */
	name: string;
	/** Checks one job's sequences. Throwing or returning an unexpected shape blocks the job. */
	screen: (request: ScreeningRequest, signal: AbortSignal) => Promise<ScreeningDecision>;
};

/** How a site or fold-server screens jobs. */
export type ScreeningPolicy = {
	/** The provider to call. */
	provider?: ScreeningProvider;
	/** Optional shorter deadline for the provider, in milliseconds. */
	timeoutMs?: number;
	/** Queue jobs without screening when no provider is configured. Off by default, so jobs are refused. */
	allowUnscreened?: boolean;
};

/** Provider name recorded when the operator turned screening off. */
export const UNSCREENED = "unscreened";

/** Message for a job refused because no screening provider is configured. */
export const NO_SCREENING_PROVIDER =
	"This job was not queued: no biosecurity screening provider is configured. Ask the operator to configure one, or to turn screening off explicitly.";

/** Message for a job refused because the provider failed to answer. */
export const SCREENING_FAILED = "This job was not queued: the biosecurity screen could not be completed. Try again later.";

/**
 * Reads an opt-out flag such as `FOLD_SERVER_ALLOW_UNSCREENED`.
 * @param value The environment variable's value.
 * @returns True only for `1`, `true` or `yes` (any case).
 */
export function parseAllowUnscreened(value: string | undefined): boolean {
	return /^(?:1|true|yes)$/i.test(value?.trim() ?? "");
}

/** Message for a hosted server started with screening turned off. */
export const HOSTED_MUST_SCREEN =
	"FOLD_SERVER_ALLOW_UNSCREENED cannot be used together with FOLD_SERVER_HOSTED: servers hosted for customers must always screen jobs.";

/**
 * Reads fold-server's screening settings from the environment. Servers hosted for customers
 * (`FOLD_SERVER_HOSTED`) may never turn screening off; personal and offline servers may, with a notice.
 * @param env The environment, `process.env` by default.
 * @returns The policy, or an error when the settings conflict.
 */
export function serverScreeningPolicy(env: Record<string, string | undefined> = process.env): { ok: true; policy: ScreeningPolicy } | { ok: false; message: string } {
	const allowUnscreened = parseAllowUnscreened(env.FOLD_SERVER_ALLOW_UNSCREENED);
	if (allowUnscreened && parseAllowUnscreened(env.FOLD_SERVER_HOSTED)) return { ok: false, message: HOSTED_MUST_SCREEN };
	return { ok: true, policy: { allowUnscreened } };
}

/**
 * Picks the sequences to screen from a job's chains, skipping ligands and empty sequences.
 * @param chains The job's chains.
 * @returns Protein, DNA and RNA sequences with their chain IDs.
 */
export function screeningSequences(chains: readonly { id: string; type: string; sequence?: string }[]): ScreeningSequence[] {
	return chains.flatMap((chain) =>
		(chain.type === "protein" || chain.type === "dna" || chain.type === "rna") && chain.sequence
			? [{ id: chain.id, type: chain.type, sequence: chain.sequence }]
			: [],
	);
}

/**
 * Describes a policy for `/api/info` and startup logs.
 * @param policy The screening policy.
 * @returns `provider` when one is configured, `unscreened` when screening is turned off, otherwise `required` (jobs are refused).
 */
export function screeningMode(policy: ScreeningPolicy): "provider" | "unscreened" | "required" {
	if (policy.provider) return "provider";
	return policy.allowUnscreened ? "unscreened" : "required";
}

/**
 * Screens a job before it is queued. Fails closed: without a provider the job is refused unless
 * the policy allows unscreened jobs, and a provider that throws or answers badly refuses it too.
 * @param request The job's kind, sequences and requester.
 * @param policy The provider and opt-out flag.
 * @returns The decision; queue the job only when `allowed` is true.
 */
export async function screenJob(request: ScreeningRequest, policy: ScreeningPolicy): Promise<ScreeningDecision> {
	const { provider } = policy;
	if (!provider) return policy.allowUnscreened ? { allowed: true, provider: UNSCREENED } : { allowed: false, reason: NO_SCREENING_PROVIDER };
	const unavailable = { allowed: false, reason: SCREENING_FAILED, provider: provider.name, unavailable: true } as const;
	if (!provider.name.trim() || provider.name === UNSCREENED || !request.sequences.length ||
		request.sequences.some((chain) => !chain.sequence.trim())) return unavailable;
	const controller = new AbortController();
	const timeout = Math.min(policy.timeoutMs ?? 45_000, 45_000);
	let timer: ReturnType<typeof setTimeout> | undefined;
	let decision: unknown;
	try {
		const deadline = new Promise<null>((resolve) => {
			timer = setTimeout(() => {
				controller.abort();
				resolve(null);
			}, timeout);
		});
		decision = await Promise.race([provider.screen(request, controller.signal), deadline]);
	} catch {
		return unavailable;
	} finally {
		clearTimeout(timer);
	}
	const answer = decision as Partial<Record<string, unknown>> | null;
	if (controller.signal.aborted || answer?.unavailable !== undefined || (answer?.allowed === true && answer.reason !== undefined)) return unavailable;
	if (answer?.allowed === true) {
		return { allowed: true, provider: provider.name, ...(typeof answer.reference === "string" ? { reference: answer.reference.slice(0, 200) } : {}) };
	}
	if (answer?.allowed === false) {
		const reason = typeof answer.reason === "string" && answer.reason.trim() ? answer.reason.trim().slice(0, 500) : "This job was refused by biosecurity screening.";
		return { allowed: false, reason, provider: provider.name };
	}
	return { allowed: false, reason: SCREENING_FAILED, provider: provider.name, unavailable: true };
}

/**
 * Picks the HTTP status for a refused job.
 * @param decision A refusal from `screenJob`.
 * @returns 503 when the provider could not be reached or answered badly, otherwise 403.
 */
export function refusalStatus(decision: { unavailable?: true }): 403 | 503 {
	return decision.unavailable ? 503 : 403;
}

/**
 * Builds the site's screening policy for design jobs. No provider is wired up yet, so design jobs
 * are refused unless `BIOSECURITY_ALLOW_UNSCREENED` turns screening off.
 * @param env The environment, `process.env` by default.
 * @returns The policy to pass to `screenJob`.
 */
export function siteScreeningPolicy(env: Record<string, string | undefined> = process.env): ScreeningPolicy {
	return { allowUnscreened: parseAllowUnscreened(env.BIOSECURITY_ALLOW_UNSCREENED) };
}
