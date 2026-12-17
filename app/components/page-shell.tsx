"use client";

import Link from "next/link";
import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";
import { APP_PATH } from "@/utils/site-url";

export function PageShell({ children }: { children: React.ReactNode }) {
	return (
		<div className="min-h-dvh flex flex-col">
			<SiteHeader
				actions={
					<Link href={APP_PATH} className="rounded-lg px-2.5 py-1 hover:bg-line/10 inline-flex items-center max-md:min-h-10">
						<span className="sm:hidden">Workbench</span>
						<span className="hidden sm:inline">Back to the workbench</span>
					</Link>
				}
			/>
			<main className="flex-1 w-full max-w-4xl mx-auto px-4 py-6">{children}</main>
			<SiteFooter />
		</div>
	);
}
