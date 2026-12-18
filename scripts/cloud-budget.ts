import { hourlyMills, usdCents } from "../utils/usage-price";
import { monthlyBudget } from "./monthly-budget";

const args = process.argv.slice(2);
if (![6, 7].includes(args.length) || (args.length === 7 && usdCents(args[6]) === null) || ![0, 1, 2, 4].every(i => /^\d+$/.test(args[i]))) {
	console.error("Usage: bun run scripts/cloud-budget.ts organizations completedJobs minutesPerJob hourlyUSD unbilledMinutes otherMonthlyUSD [maximumCostsUSD]");
	process.exitCode = 1;
} else {
	const [orgs, jobs, minutes, hourly, extra, other, limit] = args;
	const result = monthlyBudget({
		organizations: Number(orgs), jobs: Number(jobs), minutes: Number(minutes),
		millsPerHour: hourlyMills(hourly) ?? -1, unbilledMinutes: Number(extra), overhead: usdCents(other) ?? -1,
	});
	if (limit !== undefined && result.costs > Number(usdCents(limit))) {
		console.error("Estimated costs exceed the operator budget. Do not provision.");
		process.exitCode = 1;
	}
	console.log("Monthly estimate before tax, assuming all completed jobs fit their caps");
	for (const [label, cents] of Object.entries(result)) console.log(`${label.padEnd(12)} USD ${(cents / 100).toFixed(2)}`);
}
