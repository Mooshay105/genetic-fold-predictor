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

/** Parses a USD hourly rate into thousandths of a dollar for the cost estimator. */
export function hourlyMills(input: string): number | null {
	const parts = /^(\d{1,7})(?:[.,](\d{1,3}))?$/.exec(input.trim());
	return parts ? Number(parts[1]) * 1000 + Number((parts[2] ?? "").padEnd(3, "0")) : null;
}

/** Returns marked-up USD cents from thousandths of a dollar per hour and whole minutes. */
export function estimateUsage(mills: number, minutes: number): number | null {
	if (!Number.isSafeInteger(mills) || mills < 1 || mills > 9999999999 ||
		!Number.isSafeInteger(minutes) || minutes < 1 || minutes > 1440) return null;
	return Math.floor((mills * minutes + 200) / 400);
}

export type UsageSummary = {
	cap: number;
	held: number;
	reported: number;
	remaining: number;
	end: number;
};
