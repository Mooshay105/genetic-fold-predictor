import { expect, test } from "bun:test";
import { serverSelection } from "./server-selection";

test("removes legacy credentials and remembers only a server ID or a disconnected state", () => {
	const connection = { url: "https://example.test", token: "test-private-value" };
	let raw: string | null = JSON.stringify(connection);
	const storage = () => ({
		getItem: () => raw,
		setItem: (_: string, value: string) => { raw = value; },
		removeItem: () => { raw = null; },
	});
	const selection = serverSelection(storage);
	expect(selection.read()).toEqual({ disconnected: true });
	expect(raw).toBe('{"disconnected":true}');
	selection.write({ connection, userId: "user" });
	expect(selection.read()).toEqual({ connection, userId: "user" });
	expect(serverSelection(storage).read()).toEqual({ disconnected: true });
	selection.write({ serverId: "s1" });
	expect(raw).toBe('{"serverId":"s1"}');
	selection.invalidate();
	expect(selection.read()).toEqual({ serverId: "s1" });
	selection.write(null);
	expect(raw).toBeNull();
	expect(selection.read()).toBeNull();
});

test("personal connections still work in memory when browser storage is blocked", () => {
	const selection = serverSelection(() => { throw new Error("blocked"); });
	expect(selection.read()).toEqual({ disconnected: true });
	selection.write({ connection: { url: "https://example.test", token: "test-only" }, userId: "user" });
	expect(selection.read()).toHaveProperty("connection");
	selection.invalidate();
	expect(selection.read()).toEqual({ disconnected: true });
});
