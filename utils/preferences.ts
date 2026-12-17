/** Typefaces a user can pick for the whole site. */
export type Font = "comic" | "legible" | "roboto" | "system";

/** The typeface the site uses until someone picks another. */
export const DEFAULT_FONT: Font = "comic";

/** Name of the cookie that remembers the chosen typeface, so the server renders it without a flash. */
export const FONT_COOKIE = "font";

/** Name, description and CSS font stack of each typeface, in the order the settings list them. Keep the stacks in step with `app/styles.css`; the `--font-*` variables come from `next/font` in `app/fonts.ts`. */
export const FONTS: Record<Font, { label: string; description: string; stack: string }> = {
	comic: { label: "Comic Neue", description: "The friendly default.", stack: "var(--font-comic), cursive" },
	legible: {
		label: "Atkinson Hyperlegible",
		description: "Designed for low vision; every letter is easy to tell apart.",
		stack: "var(--font-legible), system-ui, sans-serif",
	},
	roboto: { label: "Roboto", description: "A plain, compact sans-serif.", stack: "var(--font-roboto), system-ui, sans-serif" },
	system: {
		label: "System",
		description: "Whatever your device uses for its own interface.",
		stack: 'system-ui, -apple-system, "Segoe UI", sans-serif',
	},
};

/** How much guidance a user asked for when they signed up. */
export type Experience = "learner" | "scientist" | "expert";

/** The choices offered after sign-up, in the order they are shown. */
export const EXPERIENCES: Record<Experience, { title: string; description: string }> = {
	learner: {
		title: "Teach me from the start",
		description: "I'm new to protein folding. Explain the science as I go, then show me around the app.",
	},
	scientist: {
		title: "Just show me the app",
		description: "I know protein folding. Give me a quick tour of where things are.",
	},
	expert: {
		title: "Let me get to work",
		description: "I know folding and this app. Skip the tour.",
	},
};

/** Preferences as they are stored in a user's Clerk unsafe metadata. */
export type StoredPreferences = {
	/** Chosen typeface. */
	font?: Font;
	/** Guidance level picked after sign-up; missing until the user has picked one. */
	experience?: Experience;
};

/**
 * Narrows an unknown value to a typeface.
 * @param value A cookie or metadata value.
 * @returns The typeface it names, or `null` for anything else.
 */
export function parseFont(value: unknown): Font | null {
	return typeof value === "string" && Object.hasOwn(FONTS, value) ? (value as Font) : null;
}

/**
 * Narrows an unknown value to a guidance level.
 * @param value A metadata or query-string value.
 * @returns The level it names, or `null` for anything else.
 */
export function parseExperience(value: unknown): Experience | null {
	return typeof value === "string" && Object.hasOwn(EXPERIENCES, value) ? (value as Experience) : null;
}

/**
 * Reads the preferences out of a user's unsafe metadata, ignoring anything malformed.
 * @param metadata The user's `unsafeMetadata`, which anyone signed in as that user can write.
 * @returns The typeface and guidance level, each `null` when unset or invalid.
 */
export function readPreferences(metadata: unknown): { font: Font | null; experience: Experience | null } {
	const record = metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>) : {};
	return { font: parseFont(record.font), experience: parseExperience(record.experience) };
}
