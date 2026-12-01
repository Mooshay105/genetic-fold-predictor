import { auth } from "@clerk/nextjs/server";
import { Suspense } from "react";
import { App } from "./components/app";
import { Marketing } from "./components/marketing";

export const maxDuration = 300;

export default async function Home() {
	const { userId } = await auth();
	if (!userId) return <Marketing />;
	return (
		<Suspense>
			<App />
		</Suspense>
	);
}
