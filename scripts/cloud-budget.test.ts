import { expect, test } from "bun:test";
import { monthlyBudget } from "./monthly-budget";

const scenario = { organizations: 1, jobs: 20, minutes: 30, hourly: 200, unbilledMinutes: 60, overhead: 500 };

test("unbilled time reduces margin without billing the organization", () => {
	expect(monthlyBudget(scenario)).toEqual({ unit: 150, income: 4000, compute: 2200, costs: 2700, balance: 1300 });
	expect(monthlyBudget({ ...scenario, jobs: 0, unbilledMinutes: 600 }).balance).toBe(-1500);
	expect(() => monthlyBudget({ ...scenario, jobs: -1 })).toThrow();
	expect(() => monthlyBudget({ ...scenario, jobs: Number.MAX_SAFE_INTEGER })).toThrow();
});
