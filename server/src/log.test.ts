import { expect, test } from "bun:test";
import { LogBuffer, errorText } from "./log";

test("errorText reads messages from errors and stringifies anything else", () => {
	expect(errorText(new Error("boom"))).toBe("boom");
	expect(errorText("plain")).toBe("plain");
	expect(errorText(42)).toBe("42");
});

test("splits output into lines and keeps partial lines until they finish", () => {
	const echoed: string[] = [];
	const log = new LogBuffer((text) => echoed.push(text), () => 0);
	log.output("boltz a", "Downloading weights\nRunning ");
	log.output("boltz a", "structure prediction\n");
	expect(log.recent().map((line) => line.text)).toEqual([
		"boltz a: Downloading weights",
		"boltz a: Running structure prediction",
	]);
	expect(echoed).toHaveLength(2);
});

test("progress bars replace each other and reach the console at most every 15 s", () => {
	let now = 0;
	const echoed: string[] = [];
	const log = new LogBuffer((text) => echoed.push(text), () => now);
	log.output("boltz a", "Predicting 10%\r");
	now = 1_000;
	log.output("boltz a", "Predicting 20%\r");
	now = 20_000;
	log.output("boltz a", "Predicting 90%\r");
	expect(log.recent().map((line) => line.text)).toEqual(["boltz a: Predicting 90%"]);
	expect(echoed).toEqual(["boltz a: Predicting 10%", "boltz a: Predicting 90%"]);
	log.output("boltz a", "Done\n");
	expect(log.recent().map((line) => line.text)).toEqual(["boltz a: Done"]);
});

test("tqdm's bars collapse into their final state", () => {
	const log = new LogBuffer(() => {}, () => 0);
	log.output("boltz a", "Loading model\n\rPredicting:   0%|          | 0/1");
	log.output("boltz a", "\rPredicting:  50%|#####     | 0/1\rPredicting: 100%|##########| 1/1\n");
	log.output("boltz a", "Number of failed examples: 0\n");
	expect(log.recent().map((line) => line.text)).toEqual([
		"boltz a: Loading model",
		"boltz a: Predicting: 100%|##########| 1/1",
		"boltz a: Number of failed examples: 0",
	]);
});

test("flushes an unfinished line when the process ends", () => {
	const log = new LogBuffer(() => {}, () => 0);
	log.output("boltz a", "last words");
	log.end("boltz a");
	expect(log.recent().map((line) => line.text)).toEqual(["boltz a: last words"]);
});

test("keeps only the most recent lines", () => {
	const log = new LogBuffer(() => {}, () => 0);
	for (let i = 0; i < 450; i++) log.info(`line ${i}`);
	const lines = log.recent();
	expect(lines).toHaveLength(400);
	expect(lines[0].text).toBe("line 50");
});
