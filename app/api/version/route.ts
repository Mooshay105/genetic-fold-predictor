import { fetchVersionForCommit, isCommitSha } from "@/utils/site-version";

export async function GET(request: Request) {
	const asked = new URL(request.url).searchParams.get("commit") ?? "";
	const commit = isCommitSha(asked) ? asked : "";
	const latestCommit = process.env.VERCEL_GIT_COMMIT_SHA ?? "";
	const version = commit ? await fetchVersionForCommit(commit) : null;
	return Response.json({ latestCommit, commit, version }, { headers: { "Cache-Control": "no-store" } });
}
