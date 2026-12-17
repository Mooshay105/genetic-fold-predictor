/**
 * Reads one cookie's value from a `document.cookie` style string.
 * @param cookies The cookie header text, such as `a=1; font=roboto`.
 * @param name The cookie name.
 * @returns The decoded value of the first cookie with that name, or undefined when it is missing or cannot be decoded.
 */
export function readCookie(cookies: string, name: string): string | undefined {
	for (const part of cookies.split(";")) {
		const index = part.indexOf("=");
		if (index < 0 || part.slice(0, index).trim() !== name) continue;
		try {
			return decodeURIComponent(part.slice(index + 1).trim());
		} catch {
			return undefined;
		}
	}
	return undefined;
}
