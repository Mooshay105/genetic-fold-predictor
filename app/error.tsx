"use client";

import Link from "next/link";
import { primaryButton } from "./components/ui";

export default function PageError({ retry }: { retry: () => void }) {
	return (
		<main className="mx-auto flex min-h-svh max-w-lg flex-col justify-center gap-4 px-5">
			<h1 className="text-2xl font-bold">We couldn’t load this page</h1>
			<p>Try again in a moment. If you were checking out, check your billing status before starting another payment.</p>
			<div className="flex flex-wrap items-center gap-4">
				<button type="button" className={primaryButton} onClick={() => retry()}>Try again</button>
				<Link className="underline" href="/support">Get help</Link>
			</div>
		</main>
	);
}
