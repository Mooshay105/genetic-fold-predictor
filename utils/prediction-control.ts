import { flagsClient } from "@vercel/flags-core";
import { workDisabled } from "./features";

type Evaluate = (key: string, fallback: boolean) => Promise<{ value?: unknown; reason: string; outcomeType?: string }>;

/**
 * Checks the global prediction switch independently of mandatory screening.
 * @param evaluate Server-side flag evaluation, with a closed fallback.
 * @returns True only for an explicit, active global enablement.
 */
export async function predictionsEnabled(evaluate: Evaluate = (key, fallback) => flagsClient.evaluate(key, fallback)): Promise<boolean> {
	if (workDisabled()) return false;
	try {
		const result = await evaluate("predictions-enabled", false);
		return result.reason === "fallthrough" && result.outcomeType === "value" && result.value === true;
	} catch {
		return false;
	}
}
