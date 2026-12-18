import { APP_PATH, PUBLIC_PAGES } from "../utils/site-url";

const base = "https://site.invalid";
const pages = new Map();
const links = [];
const failures = [];

for (const { path, draft } of PUBLIC_PAGES) {
	const file = Bun.file(".next/server/app" + (path === "/" ? "/index" : path) + ".html");
	const ids = new Set();
	pages.set(path, ids);
	let headings = 0;
	let main = 0;
	let excluded = false;
	const parser = new HTMLRewriter()
		.on("h1", { element() { headings++; } })
		.on("main", { element() { main++; } })
		.on("[id]", { element(node) {
			const id = node.getAttribute("id");
			if (ids.has(id)) failures.push(path + " has a duplicate ID");
			ids.add(id);
		} })
		.on("a[href]", { element(node) {
			const target = new URL(node.getAttribute("href"), base + path);
			if (target.origin === base) links.push({ from: path, target });
			else if (!["https:", "mailto:"].includes(target.protocol)) failures.push(path + " has an unexpected link scheme");
		} })
		.on('meta[name="robots"]', { element(node) {
			const rules = node.getAttribute("content")?.toLowerCase().split(/[,\s]+/);
			excluded = Boolean(rules?.includes("noindex") && rules.includes("nofollow"));
		} });
	await parser.transform(new Response(file)).text();
	if (headings !== 1 || main !== 1) failures.push(path + " needs one main landmark and one primary heading");
	if (draft && !excluded) failures.push(path + " needs draft search exclusions");
}

for (const { from, target } of links) {
	if (target.pathname === APP_PATH) continue;
	const ids = pages.get(target.pathname);
	if (!ids || (target.hash && !ids.has(decodeURIComponent(target.hash.slice(1))))) {
		failures.push(from + " has a broken link to " + target.pathname);
	}
}

if (failures.length) throw new Error(failures.join("\n"));
console.log(`Checked ${pages.size} public pages and ${links.length} internal links.`);
