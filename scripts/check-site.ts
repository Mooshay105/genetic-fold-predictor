import { checkSite } from "./site-access";

const mode = process.env.SITE_MONITOR_MODE || "maintenance";
if (mode !== "maintenance" && mode !== "public") throw new Error("Invalid site monitor mode.");
const failures = await checkSite(fetch, mode);
if (failures.length) {
	for (const message of failures) console.error(message);
	process.exitCode = 1;
} else {
	console.log(`Production (${mode}) and beta sign-in checks passed.`);
}
