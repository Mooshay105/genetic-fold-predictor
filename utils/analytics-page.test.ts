import { expect, test } from "bun:test";
import { pageEvent } from "./analytics-page";

const event = {
	event: "$pageview", uuid: "test", $set_once: { $initial_referrer: "private" },
	properties: {
		distinct_id: "visitor", $current_url: "https://site.test/app?private#private",
		$referrer: "private", $set: { name: "private" }, $user_id: { unexpected: "private" },
		utm_source: "private", $title: "private",
	},
};

test("page views retain only known paths and scalar SDK identifiers", () => {
	const clean = pageEvent(event, new URL("https://site.test/app?private#private"));
	expect(clean?.properties).toEqual({ distinct_id: "visitor", $pathname: "/app", $current_url: "https://site.test/app" });
	expect(JSON.stringify(clean)).not.toContain("private");
});

test("billing, callbacks, unknown routes and unexpected events stay out of analytics", () => {
	for (const path of ["/app/billing", "/api/auth", "/app/private", "/private"]) {
		expect(pageEvent(event, new URL("https://site.test" + path))).toBeNull();
	}
	expect(pageEvent({ ...event, event: "$exception" }, new URL("https://site.test/"))).toBeNull();
});
