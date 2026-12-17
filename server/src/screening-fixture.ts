import type { ScreeningProvider } from "../../utils/biosecurity";

export const testProvider: ScreeningProvider = {
	name: "test",
	screen: async () => ({ allowed: true, provider: "test" }),
};

export const testClearance = { screening: { provider: testProvider.name, at: new Date().toISOString() } };
