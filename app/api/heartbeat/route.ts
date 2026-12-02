import { forwardHeartbeat, parseHeartbeat } from "@/utils/analytics";

export async function POST(request: Request) {
	let body: unknown;
	try {
		body = await request.json();
	} catch {
		return new Response(null, { status: 400 });
	}
	const heartbeat = parseHeartbeat(body);
	if (!heartbeat) return new Response(null, { status: 400 });
	const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
	if (key) await forwardHeartbeat(heartbeat, key);
	return new Response(null, { status: 204 });
}
