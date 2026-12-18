import { predictionsEnabled } from "@/utils/prediction-control";

export async function GET() {
	const enabled = process.env.VERCEL_ENV !== "preview" && await predictionsEnabled();
	return new Response(enabled ? "enabled" : "paused", {
		headers: { "Cache-Control": "private, no-store" },
	});
}
