import { checkSite } from "./site-access";

const failures = await checkSite(fetch);
if (failures.length) {
	for (const message of failures) console.error(message);
	process.exitCode = 1;
} else {
	console.log("Production maintenance and beta sign-in checks passed.");
}
