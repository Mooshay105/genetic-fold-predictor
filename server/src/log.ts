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

/** Shortest gap between progress lines echoed to the console, in milliseconds. */
const PROGRESS_ECHO_MS = 15_000;

/**
 * Keeps the last few hundred log lines for the status UI and echoes them to
 * the console. Progress bars (lines ending in `\r`, like tqdm's) replace each
 * other instead of piling up, and reach the console at most every 15 seconds.
 */
export class LogBuffer {
	private lines: LogLine[] = [];
	private partial = new Map<string, string>();
	private lastProgress: { source: string; index: number } | null = null;
	private lastEcho = -Infinity;

	constructor(
		private readonly echo: (text: string) => void = (text) => console.log(text),
		private readonly now: () => number = Date.now,
	) {}

	info(text: string) {
		this.push(text, false);
		this.echo(`[${new Date(this.now()).toISOString()}] ${text}`);
	}

	output(source: string, chunk: string) {
		let text = (this.partial.get(source) ?? "") + chunk;
		let match: RegExpMatchArray | null;
		while ((match = text.match(/\r\n|\n|\r/))) {
			const end = match.index ?? 0;
			const line = text.slice(0, end).trimEnd();
			const progress = match[0] === "\r";
			text = text.slice(end + match[0].length);
			if (line === "") continue;
			this.addOutput(source, line, progress);
		}
		this.partial.set(source, text);
	}

	end(source: string) {
		const rest = (this.partial.get(source) ?? "").trim();
		this.partial.delete(source);
		if (rest !== "") this.addOutput(source, rest, false);
		if (this.lastProgress?.source === source) this.lastProgress = null;
	}

	recent(): LogLine[] {
		return [...this.lines];
	}

	private addOutput(source: string, line: string, progress: boolean) {
		const text = `${source}: ${line}`;
		const time = this.now();
		const replace =
			this.lastProgress?.source === source && this.lastProgress.index === this.lines.length - 1;
		if (replace) this.lines.pop();
		this.push(text, progress, source);
		if (!progress || time - this.lastEcho >= PROGRESS_ECHO_MS) {
			if (progress) this.lastEcho = time;
			this.echo(text);
		}
	}

	private push(text: string, progress: boolean, source = "") {
		this.lines.push({ at: new Date(this.now()).toISOString(), text });
		if (this.lines.length > MAX_LINES) {
			this.lines.shift();
			if (this.lastProgress) this.lastProgress.index -= 1;
		}
		this.lastProgress = progress ? { source, index: this.lines.length - 1 } : null;
	}
}
