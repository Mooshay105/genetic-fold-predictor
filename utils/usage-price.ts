/** Parses a USD input into exact cents or returns null for unsupported amounts. */
export function usdCents(input: unknown): number | null {
	if (typeof input !== "string" || input.length > 11) return null;
	const parts = /^(\d{1,7})(?:[.,](\d{1,2}))?$/.exec(input.trim());
	if (!parts) return null;
	return Number(parts[1]) * 100 + Number((parts[2] ?? "").padEnd(2, "0"));
}

/** Applies the 50% markup to integer cost cents, rounding half a cent up once. */
export function usagePrice(costCents: number): number {
	if (!Number.isSafeInteger(costCents) || costCents < 0 || costCents > 999999999) throw new Error("Invalid cost");
	return Math.floor((costCents * 3 + 1) / 2);
}

/** Estimates one marked-up charge from a USD hourly rate in cents and billed minutes. */
export function estimateUsage(hourlyCents: number, minutes: number): number | null {
	if (!Number.isSafeInteger(hourlyCents) || hourlyCents < 1 || hourlyCents > 999999999 ||
		!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440) return null;
	return Math.floor((hourlyCents * minutes + 20) / 40);
}

export type UsageSummary = {
	cap: number;
	held: number;
	reported: number;
	remaining: number;
	end: number;
};
