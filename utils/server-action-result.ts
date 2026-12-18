import type { ActionResult } from "./org-server-actions";

/**
 * Converts transport failures into a safe message without retrying a possible write.
 * @param request Shared server action already sent to the site.
 * @returns The action result or a recovery instruction.
 */
export async function serverActionResult<T>(request: Promise<ActionResult<T>>): Promise<ActionResult<T>> {
	try {
		return await request;
	} catch {
		return { ok: false, message: "Couldn’t confirm the server settings. Refresh the page to check them before trying again." };
	}
}
