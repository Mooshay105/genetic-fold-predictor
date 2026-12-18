"use client";

import { SiteFooter } from "./site-footer";
import { SiteHeader } from "./site-header";
import { WorkbenchLink } from "./workbench-link";

export function PageShell({ children }: { children: React.ReactNode }) {
	return (
		<div className="min-h-dvh flex flex-col">
			<a href="#main-content" className="skip-link">Skip to main content</a>
			<SiteHeader
				actions={
					<WorkbenchLink className="rounded-lg px-2.5 py-1 hover:bg-line/10 inline-flex items-center max-md:min-h-10">
						<span className="sm:hidden">Workbench</span>
						<span className="hidden sm:inline">Back to the workbench</span>
					</WorkbenchLink>
				}
			/>
			<main id="main-content" tabIndex={-1} className="flex-1 w-full min-w-0 wrap-anywhere max-w-4xl mx-auto px-4 py-6">{children}</main>
			<SiteFooter />
		</div>
	);
}
