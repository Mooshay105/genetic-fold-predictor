import { auth } from "@clerk/nextjs/server";
import type { Metadata } from "next";
import { Suspense } from "react";
import { WorkbenchSignIn } from "@/app/components/workbench-link";
import { App } from "@/app/components/app";
import { submissionsEnabled } from "@/utils/prediction-control";
import { APP_PATH, NO_INDEX, pageMetadata } from "@/utils/site-url";

export const metadata: Metadata = {
	...pageMetadata(APP_PATH, "Workbench", "Build folding jobs, queue them on your fold-server and inspect the results."),
	robots: NO_INDEX,
};

export default async function AppPage() {
	const session = await auth();
	if (!session.userId) return <WorkbenchSignIn />;
	return (
		<Suspense>
			<App designEnabled={false} submissionsEnabled={await submissionsEnabled()} />
		</Suspense>
	);
}
