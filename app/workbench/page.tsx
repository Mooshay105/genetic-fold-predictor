import type { Metadata } from "next";
import { Suspense } from "react";
import { App } from "../components/app";

export const maxDuration = 300;

export const metadata: Metadata = {
	title: "Workbench - Genetic Fold Predictor",
};

export default function WorkbenchPage() {
	return (
		<Suspense>
			<App />
		</Suspense>
	);
}
