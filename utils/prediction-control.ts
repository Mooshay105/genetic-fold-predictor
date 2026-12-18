import { flagsClient } from "@vercel/flags-core";
import { siteScreeningAvailable } from "./biosecurity";
import { previewPermission } from "./preview-permission";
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

/**
 * Checks readiness for the signed-in workbench and each job permit.
 * @param env Trusted deployment metadata.
 * @param readPreview Reads the current deployment’s flags without exposing them to the browser.
 * @returns Whether this deployment is accepting screened submissions.
 */
export async function submissionsEnabled(
	env: Record<string, string | undefined> = process.env,
	readPreview: () => Promise<unknown> = () => flagsClient.getDatafile(),
): Promise<boolean> {
	if (workDisabled(env)) return false;
	if (env.VERCEL_ENV !== "preview") return siteScreeningAvailable() && predictionsEnabled();
	if (env.VERCEL_GIT_COMMIT_REF !== "main") return false;
	try {
		return previewPermission(await readPreview());
	} catch {
		return false;
	}
}
