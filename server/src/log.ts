/** One line in the server log. */
export type LogLine = {
	/** When the line was written, as an ISO timestamp. */
	at: string;
	/** The text, without a trailing newline. */
	text: string;
};

/**
 * Turns a thrown value into readable text.
 * @param error Whatever was thrown or rejected.
 * @returns The error's message, or the value as a string.
 */
export function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

/** Most lines the log keeps for the status UI. */
const MAX_LINES = 400;

/**
 * Keeps the last few hundred log lines for the status UI and echoes them to the console.
 */
export class LogBuffer {
	private lines: LogLine[] = [];

	constructor(
		private readonly echo: (text: string) => void = (text) => console.log(text),
		private readonly now: () => number = Date.now,
	) {}

	info(text: string) {
		const at = new Date(this.now()).toISOString();
		this.lines.push({ at, text });
		if (this.lines.length > MAX_LINES) this.lines.shift();
		this.echo(`[${at}] ${text}`);
	}

	recent(): LogLine[] {
		return [...this.lines];
	}
}
