/** Longest structure text a design request may carry, kept under the 1 MB limit of Next.js server actions. */
export const MAX_DESIGN_INPUT_CHARS = 900_000;

/** Values of a feature flag environment variable that turn the feature on, compared in lower case. */
export const FLAG_ON_VALUES: readonly string[] = ["1", "true", "on", "yes"];

/**
 * Reads whether protein design is turned on with the `FEATURE_DESIGN` environment variable.
 * It is off unless the variable is set to one of {@link FLAG_ON_VALUES}.
 * @param env Environment to read, `process.env` by default.
 * @returns True when the design tools may be shown and run.
 */
export function isDesignEnabled(env: Record<string, string | undefined> = process.env): boolean {
	const value = env.FEATURE_DESIGN?.trim().toLowerCase();
	return value !== undefined && FLAG_ON_VALUES.includes(value);
}

/** Returns whether new work is disabled in the supplied environment. */
export function workDisabled(env: Record<string, string | undefined> = process.env): boolean {
	return FLAG_ON_VALUES.includes(env.WORK_KILL_SWITCH?.trim().toLowerCase() ?? "");
}
