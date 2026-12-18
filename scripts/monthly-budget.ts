import { PRO_MONTHLY_USD } from "../utils/pricing-currency";
import { estimateUsage } from "../utils/usage-price";

type Scenario = {
	organizations: number;
	jobs: number;
	minutes: number;
	hourly: number;
	unbilledMinutes: number;
	overhead: number;
};

export function monthlyBudget({ organizations, jobs, minutes, hourly, unbilledMinutes, overhead }: Scenario) {
	const unit = estimateUsage(hourly, minutes);
	if (unit === null || ![organizations, jobs, unbilledMinutes, overhead].every(value => Number.isSafeInteger(value) && value >= 0)) {
		throw new Error("Check organization count, job count, hourly cost, minutes and overhead.");
	}
	const billableMinutes = minutes * jobs;
	const compute = Math.ceil((billableMinutes + unbilledMinutes) * hourly / 60);
	const income = organizations * PRO_MONTHLY_USD * 100 + jobs * unit;
	const costs = compute + overhead;
	if (![income, costs, hourly * (billableMinutes + unbilledMinutes)].every(Number.isSafeInteger)) throw new Error("Scenario too large.");
	return { unit, income, compute, costs, balance: income - costs };
}
