import { expect, test } from "bun:test";
import { LogBuffer, errorText } from "./log";

test("errorText reads messages from errors and stringifies anything else", () => {
	expect(errorText(new Error("boom"))).toBe("boom");
	expect(errorText("plain")).toBe("plain");
	expect(errorText(42)).toBe("42");
});

test("records lines with their time and echoes them with a timestamp", () => {
	const echoed: string[] = [];
	const log = new LogBuffer((text) => echoed.push(text), () => 0);
	log.info("hello");
	expect(log.recent()).toEqual([{ at: "1970-01-01T00:00:00.000Z", text: "hello" }]);
	expect(echoed).toEqual(["[1970-01-01T00:00:00.000Z] hello"]);
});

test("keeps only the most recent lines", () => {
	const log = new LogBuffer(() => {}, () => 0);
	for (let i = 0; i < 450; i++) log.info(`line ${i}`);
	const lines = log.recent();
	expect(lines).toHaveLength(400);
	expect(lines[0].text).toBe("line 50");
});
