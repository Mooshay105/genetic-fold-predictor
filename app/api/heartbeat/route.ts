import { forwardHeartbeat, parseHeartbeat } from "@/utils/analytics";
import { workAccess } from "@/utils/work-access";

const MAX_BYTES = 2048;

export async function POST(request: Request) {
	const access = await workAccess("heartbeat");
	if (!access.ok) return new Response(null, { status: access.status });
	if (Number(request.headers.get("content-length")) > MAX_BYTES) return new Response(null, { status: 413 });
	const reader = request.body?.getReader();
	if (!reader) return new Response(null, { status: 400 });
	const data = new Uint8Array(MAX_BYTES);
	let size = 0;
	let body: unknown;
	try {
		while (true) {
			const { done, value } = await reader.read();
			if (done) break;
			if (size + value.length > MAX_BYTES) {
				void reader.cancel().catch(() => {});
				return new Response(null, { status: 413 });
			}
			data.set(value, size);
			size += value.length;
		}
		body = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(data.subarray(0, size)));
	} catch {
		return new Response(null, { status: 400 });
	} finally {
		reader.releaseLock();
	}
	const heartbeat = parseHeartbeat(body);
	if (!heartbeat) return new Response(null, { status: 400 });
	const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
	if (key) await forwardHeartbeat(heartbeat, key);
	return new Response(null, { status: 204 });
}
