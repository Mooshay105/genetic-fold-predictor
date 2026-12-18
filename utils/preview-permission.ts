const FLAGS_PROJECT = "prj_Gze7F5dQzskUOErDPIKRWDci4OuD";

function record(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function fixedValue(definition: unknown): boolean | undefined {
	if (!record(definition) || !record(definition.environments) || definition.experiment !== undefined) return;
	const variants = definition.variants;
	if (!Array.isArray(variants) || variants.length !== 2 || !variants.includes(false) || !variants.includes(true)) return;
	const config = definition.environments.preview;
	const index = record(config) && Object.keys(config).length === 1 ? config.fallthrough : config;
	if (index === 0 || index === 1) return variants[index];
}

/**
 * Checks a Vercel Flags datafile for this project's fixed Preview controls.
 * @param data Untrusted flag configuration returned by Vercel.
 * @returns True only when all three controls explicitly permit screened work.
 */
export function previewPermission(data: unknown): boolean {
	if (!record(data) || data.projectId !== FLAGS_PROJECT || data.environment !== "preview" || !record(data.definitions)) return false;
	const flags = data.definitions;
	return fixedValue(flags["maintenance-mode"]) === false
		&& fixedValue(flags["screening-available"]) === true
		&& fixedValue(flags["predictions-enabled"]) === true;
}
