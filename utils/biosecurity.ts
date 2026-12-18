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
			/** Provider that cleared the job. */
			provider: string;
			/** The provider's reference for this check, kept with the job for audits. */
			reference?: string;
			/** Optional note kept with the job, such as chains too short to screen. */
			note?: string;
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
	/** Optional deadline for the provider, in milliseconds. Capped at 45 seconds, or one hour in the background. */
	timeoutMs?: number;
	/** Screen after the job is accepted, in the `screening` status, for providers that take minutes. */
	background?: boolean;
};

/**
 * Checks that a provider name can identify a real clearance.
 * @param name Provider name from the screening policy.
 * @returns False for missing names and the legacy marker for skipped screening.
 */
export function validScreeningProviderName(name: string | undefined): name is string {
	return !!name?.trim() && name.trim().toLowerCase() !== "unscreened";
}

/** Message for a job refused because no screening provider is configured. */
export const NO_SCREENING_PROVIDER =
	"This server needs a biosecurity screening provider before it can accept jobs. Contact the server operator.";

/** Message for a job refused because the provider failed to answer. */
export const SCREENING_FAILED = "This job was not queued: the biosecurity screen could not be completed. Try again later.";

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
 * @returns `provider` for a configured screener or `required` when jobs must be refused.
 */
export function screeningMode(policy: ScreeningPolicy): "provider" | "required" {
	return validScreeningProviderName(policy.provider?.name) ? "provider" : "required";
}

/**
 * Requires an explicit clearance from the configured provider before queueing work.
 * @param request The job's kind, sequences and requester.
 * @param policy The screening provider and optional deadline.
 * @returns The decision; queue the job only when `allowed` is true.
 */
export async function screenJob(request: ScreeningRequest, policy: ScreeningPolicy): Promise<ScreeningDecision> {
	const { provider } = policy;
	if (!provider) return { allowed: false, reason: NO_SCREENING_PROVIDER, unavailable: true };
	const unavailable = { allowed: false, reason: SCREENING_FAILED, provider: provider.name, unavailable: true } as const;
	if (!validScreeningProviderName(provider.name) || !request.sequences.length ||
		request.sequences.some((chain) => !chain.sequence.trim())) return unavailable;
	const controller = new AbortController();
	const cap = policy.background ? 3_600_000 : 45_000;
	const timeout = Math.min(policy.timeoutMs ?? cap, cap);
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
		return {
			allowed: true,
			provider: provider.name,
			...(typeof answer.reference === "string" ? { reference: answer.reference.slice(0, 200) } : {}),
			...(typeof answer.note === "string" && answer.note.trim() ? { note: answer.note.trim().slice(0, 500) } : {}),
		};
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
 * Returns whether the website lets people submit jobs. Off until the owner sets
 * `NEXT_PUBLIC_SCREENING_AVAILABLE=1` after verifying a screening provider; each
 * fold-server still refuses jobs it cannot screen.
 * @param value The setting, read from the build environment by default.
 * @returns True only for the exact value `1`.
 */
export function siteScreeningAvailable(value: string | undefined = process.env.NEXT_PUBLIC_SCREENING_AVAILABLE): boolean {
	return value === "1";
}

/** The workbench and server actions share this notice while job submission is closed. */
export const SCREENING_PAUSED = "Predictions are paused until biosecurity screening is available. You can still view existing results.";
