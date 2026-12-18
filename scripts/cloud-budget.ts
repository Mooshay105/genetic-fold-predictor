import { usdCents } from "../utils/usage-price";
import { monthlyBudget } from "./monthly-budget";

const args = process.argv.slice(2);
if (args.length !== 6 || ![0, 1, 2, 4].every(i => /^\d+$/.test(args[i]))) {
	console.error("Usage: bun run scripts/cloud-budget.ts organizations completedJobs minutesPerJob hourlyUSD unbilledMinutes otherMonthlyUSD");
	process.exitCode = 1;
} else {
	const [orgs, jobs, minutes, hourly, extra, other] = args;
	const result = monthlyBudget({
		organizations: Number(orgs), jobs: Number(jobs), minutes: Number(minutes),
		hourly: usdCents(hourly) ?? -1, unbilledMinutes: Number(extra), overhead: usdCents(other) ?? -1,
	});
	console.log("Monthly estimate before tax, assuming all completed jobs fit their caps");
	for (const [label, cents] of Object.entries(result)) console.log(`${label.padEnd(12)} USD ${(cents / 100).toFixed(2)}`);
}
