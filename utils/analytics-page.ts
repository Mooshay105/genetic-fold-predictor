import { APP_PATH, isPublicPage } from "./site-url";

const allowed = new Set([
	"token", "distinct_id", "$user_id", "$device_id", "$anon_distinct_id", "$session_id", "$window_id",
	"$lib", "$lib_version", "$cookieless_mode", "$process_person_profile", "$is_identified",
]);

/** Returns only SDK identifiers and known page paths, omitting billing, queries, referrers and person updates. */
export function pageEvent(
	capture: { event: string; properties: Record<string, unknown>; uuid: string; timestamp?: Date } | null, location: Pick<Location, "origin" | "pathname">,
) {
	if (!capture || !["$pageview", "$identify"].includes(capture.event)) return null;
	const path = location.pathname;
	if (path !== APP_PATH && !isPublicPage(path)) return null;
	const properties: Record<string, unknown> = {};
	for (const [key, value] of Object.entries(capture.properties)) {
		if (allowed.has(key) && ["string", "number", "boolean"].includes(typeof value)) properties[key] = value;
	}
	properties.$pathname = path;
	properties.$current_url = location.origin + path;
	return { event: capture.event, uuid: capture.uuid, timestamp: capture.timestamp, properties };
}
