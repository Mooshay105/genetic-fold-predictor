import { refusalStatus, screenJob, type ScreeningProvider, type ScreeningSequence } from "./biosecurity";

type DesignReview = {
	stage: "input" | "output";
	requester: string;
	coverage?: { sequences: ScreeningSequence[]; expectedChains: number };
};

type Refusal = {
	at: string;
	kind: "design";
	stage: DesignReview["stage"];
	requester: string;
	provider?: string;
	outcome: "refused" | "unavailable";
};

type DesignPolicy = {
	provider?: ScreeningProvider;
	record: (entry: Refusal) => void;
};

/**
 * Requires complete input or output coverage before design data may pass.
 * @param review Server-derived chain count and corresponding sequences for one stage.
 * @param policy Trusted screening provider and metadata-only refusal sink.
 * @returns A safe refusal or null for a verified clearance.
 */
export async function reviewDesign(review: DesignReview, policy: DesignPolicy) {
	const { stage, requester } = review;
	const { expectedChains, sequences } = review.coverage ?? { expectedChains: 0, sequences: [] };
	const ids = new Set(sequences.map((chain) => chain.id.trim()));
	const complete = expectedChains > 0 && sequences.length === expectedChains && ids.size === expectedChains &&
		!ids.has("") && sequences.every((chain) => chain.sequence.trim().length > 0);
	const decision = complete && policy.provider
		? await screenJob({ kind: "design", sequences, requester }, { provider: policy.provider })
		: { allowed: false, unavailable: true } as const;
	if (decision.allowed) return null;
	const status = refusalStatus(decision);
	policy.record({
		at: new Date().toISOString(), kind: "design", stage, requester, provider: policy.provider?.name,
		outcome: status === 503 ? "unavailable" : "refused",
	});
	return {
		ok: false,
		status,
		message: status === 503 ? "Design screening could not be completed. Try again later." : "Biosecurity screening refused this design.",
	} as const;
}
