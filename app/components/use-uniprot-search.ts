"use client";

import { useEffect, useState } from "react";
import { UniprotEntry, searchUniprot } from "@/utils/uniprot";

const DEBOUNCE_MS = 350;

/** The outcome of the last finished search. */
type SearchState = {
	/** The trimmed text the search ran for. */
	query: string;
	/** Entries found. */
	results: UniprotEntry[];
	/** Error message, empty when the search worked. */
	error: string;
};

export function useUniprotSearch(text: string) {
	const query = text.trim();
	const [state, setState] = useState<SearchState>({ query: "", results: [], error: "" });

	useEffect(() => {
		if (query === "") return;
		const controller = new AbortController();
		const timer = setTimeout(() => {
			searchUniprot(query, controller.signal).then(
				(results) => setState({ query, results, error: "" }),
				(error: unknown) => {
					if (controller.signal.aborted) return;
					setState({ query, results: [], error: error instanceof Error ? error.message : String(error) });
				},
			);
		}, DEBOUNCE_MS);
		return () => {
			clearTimeout(timer);
			controller.abort();
		};
	}, [query]);

	const current = query !== "" && state.query === query;
	return {
		query,
		results: current ? state.results : [],
		error: current ? state.error : "",
		loading: query !== "" && !current,
	};
}
