/** Props for a page's title block. */
type PageIntroProps = {
	/** The page heading. */
	title: string;
	/** One or two sentences under the heading. */
	children: React.ReactNode;
};

export function PageIntro({ title, children }: PageIntroProps) {
	return (
		<div className="flex flex-col gap-3 pb-6 border-b-2 border-line">
			<h1 className="text-4xl sm:text-5xl font-bold">{title}</h1>
			<p className="text-lg text-secondary-font-color max-w-[40rem]">{children}</p>
		</div>
	);
}

/** Props for one titled section of a text page. */
type ProseSectionProps = {
	/** The section heading. */
	title: string;
	/** The section body. */
	children: React.ReactNode;
};

export function ProseSection({ title, children }: ProseSectionProps) {
	return (
		<section className="flex flex-col gap-3 py-6 border-b border-line/25 last:border-b-0">
			<h2 className="text-2xl font-bold">{title}</h2>
			{children}
		</section>
	);
}

export function DraftNotice() {
	return (
		<div role="note" className="mb-6 rounded-xl border-2 border-line p-4 flex flex-col gap-1">
			<p className="font-bold">[TO BE REVIEWED BY A LAWYER]</p>
			<p className="text-secondary-font-color">
				DRAFT. This page has not been reviewed by a lawyer and may change before it takes effect.
			</p>
		</div>
	);
}
