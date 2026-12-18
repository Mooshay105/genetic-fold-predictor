import { readFile } from "node:fs/promises";
import { expect, test } from "bun:test";
import { hourlyMills } from "../utils/usage-price";
import { monthlyBudget } from "./monthly-budget";

const scenario = { organizations: 1, jobs: 20, minutes: 30, millsPerHour: 2000, unbilledMinutes: 60, overhead: 500 };

test("unbilled time reduces margin without billing the organization", () => {
	expect(monthlyBudget(scenario)).toEqual({ unit: 150, income: 4000, compute: 2200, costs: 2700, balance: 1300 });
	expect(monthlyBudget({ ...scenario, jobs: 0, unbilledMinutes: 600 }).balance).toBe(-1500);
	expect(() => monthlyBudget({ ...scenario, jobs: -1 })).toThrow();
	expect(() => monthlyBudget({ ...scenario, jobs: Number.MAX_SAFE_INTEGER })).toThrow();
});

test("fractional hourly rates round only after pricing the duration", () => {
	expect(hourlyMills("0.684")).toBe(684);
	expect(hourlyMills("0,684")).toBe(684);
	expect(hourlyMills("0.6845")).toBeNull();
	expect(monthlyBudget({ ...scenario, millsPerHour: 684 })).toEqual({
		unit: 51, income: 2020, compute: 753, costs: 1253, balance: 767,
	});
});

test("the Azure template contains only cost alerts and has no default budget or recipient", async () => {
	const template = JSON.parse(await readFile(new URL("../infra/azure-budget.json", import.meta.url), "utf8"));
	expect(template.resources).toHaveLength(1);
	expect(template.resources[0].type).toBe("Microsoft.Consumption/budgets");
	expect(template.parameters.ownerEmail).toEqual({ type: "secureString" });
	expect(template.parameters.monthlyBudgetInBillingCurrency).toEqual({ type: "int", minValue: 1 });
	const alerts = template.resources[0].properties.notifications;
	expect([alerts.warning.threshold, alerts.limit.threshold]).toEqual([75, 100]);
});
