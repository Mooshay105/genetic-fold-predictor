"use client";

import { useState } from "react";
import { CrossIcon } from "./icons";
import { dialogClass, control } from "./ui";
import { useModal } from "./use-modal";
import { Predictor } from "./use-predictor";
import { useUniprotSearch } from "./use-uniprot-search";
import { uniprotEntryUrl } from "@/utils/uniprot";

export function UniprotDialog({ p }: { p: Predictor }) {
	const [text, setText] = useState("");
	const [modalRef, onBackdropClick] = useModal(p.searchOpen, () => p.setSearchOpen(false));
	const search = useUniprotSearch(text);

	return (
		<dialog
			ref={modalRef}
			onClick={onBackdropClick}
			className={`${dialogClass} w-[min(40rem,calc(100vw-2rem))]`}
		>
			<div className="flex flex-col max-h-[calc(80vh-4px)] max-md:max-h-[calc(100dvh-1rem)] p-3 gap-2">
				<div className="flex flex-row justify-between items-center">
					<h2 className="text-xl font-bold">Search UniProt</h2>
					<button
						onClick={() => p.setSearchOpen(false)}
						aria-label="Close"
						className="rounded p-1 hover:bg-line/10 cursor-pointer max-md:min-h-10 max-md:min-w-10 inline-flex items-center justify-center"
					>
						<CrossIcon />
					</button>
				</div>
				<input
					type="search"
					data-autofocus
					value={text}
					onChange={(event) => setText(event.target.value)}
					placeholder="Protein name, gene or accession, e.g. insulin human or P01308"
					aria-label="Search UniProt"
					className={control}
				/>
				<ul className="min-h-0 flex-1 overflow-y-auto flex flex-col gap-1 pr-1" aria-busy={search.loading}>
					{search.results.map((entry) => (
						<li key={entry.accession} className="flex flex-row items-stretch gap-1">
							<button
								onClick={() => p.addUniprotEntry(entry)}
								className="flex-1 min-w-0 text-left rounded px-2 py-1 hover:bg-line/10 focus-visible:bg-line/10 flex flex-col sm:flex-row sm:justify-between gap-0.5 sm:gap-4 cursor-pointer"
							>
								<span className="min-w-0">
									<span className="block truncate">{entry.name}</span>
									<span className="block truncate text-secondary-font-color text-sm italic">
										{entry.organism}
									</span>
								</span>
								<span className="text-secondary-font-color whitespace-nowrap text-xs sm:text-base">
									{entry.sequence.length} aa · {entry.accession}
								</span>
							</button>
							<a
								href={uniprotEntryUrl(entry)}
								target="_blank"
								rel="noreferrer"
								aria-label={`Open ${entry.accession} on UniProt`}
								className="rounded px-2 flex items-center text-secondary-font-color hover:bg-line/10 underline text-sm"
							>
								View
							</a>
						</li>
					))}
					{search.query === "" && (
						<li className="text-secondary-font-color px-2 py-4 text-center">
							Search reviewed UniProtKB entries by name, gene or organism, or paste an accession.
						</li>
					)}
					{search.loading && (
						<li className="text-secondary-font-color px-2 py-4 text-center">Searching UniProt...</li>
					)}
					{search.error !== "" && (
						<li role="alert" className="text-red-600 px-2 py-4 text-center">
							{search.error}
						</li>
					)}
					{search.query !== "" && !search.loading && search.error === "" && search.results.length === 0 && (
						<li className="text-secondary-font-color px-2 py-4 text-center">
							No UniProt entries match “{search.query}”.
						</li>
					)}
				</ul>
				<p className="text-secondary-font-color text-xs">
					Data from UniProt, licensed under CC BY 4.0.
				</p>
			</div>
		</dialog>
	);
}
