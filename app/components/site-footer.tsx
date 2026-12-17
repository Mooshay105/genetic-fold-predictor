import Link from "next/link";
import { PUBLIC_PAGES } from "@/utils/site-url";

/** The repository, linked from every public page. */
const SOURCE_URL = "https://github.com/Mooshay105/protein-fold-predictor";

export function SiteFooter() {
	return (
		<footer className="max-w-6xl w-full mx-auto px-4 sm:px-8 py-6 flex flex-row flex-wrap gap-x-6 gap-y-2 text-secondary-font-color text-sm">
			{PUBLIC_PAGES.filter((page) => page.title && (!page.draft || page.path === "/privacy")).map((page) => (
				<Link key={page.path} href={page.path} className="underline hover:text-font-color">
					{page.title}
				</Link>
			))}
			<a href={SOURCE_URL} target="_blank" rel="noreferrer" className="underline hover:text-font-color">
				Source code
			</a>
			<span>Licensed under the GPL 3.0.</span>
		</footer>
	);
}
