import type { Metadata } from "next";
import { Suspense } from "react";
import { pageMetadata } from "@/utils/site-url";
import { App } from "../components/app";

export const maxDuration = 300;

export const metadata: Metadata = pageMetadata("/workbench", "Workbench");

export default function WorkbenchPage() {
	return (
		<Suspense>
			<App />
		</Suspense>
	);
}
