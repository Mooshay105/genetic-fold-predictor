"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { SiteVersion, hasNewerDeploy, parseSiteVersion, versionLabel } from "@/utils/site-version";

const PAGE_COMMIT = process.env.BUILD_COMMIT ?? "";

async function loadSiteVersion(): Promise<SiteVersion | null> {
	try {
		const query = PAGE_COMMIT ? `?commit=${encodeURIComponent(PAGE_COMMIT)}` : "";
		const response = await fetch(`/api/version${query}`, { cache: "no-store" });
		if (!response.ok) return null;
		return parseSiteVersion(await response.json());
	} catch {
		return null;
	}
}

export function useSiteVersion() {
	const [version, setVersion] = useState<string | null>(null);
	const [newCommit, setNewCommit] = useState<string | null>(null);
	const dismissedRef = useRef("");

	useEffect(() => {
		if (!PAGE_COMMIT) return;
		let live = true;
		loadSiteVersion().then((info) => {
			if (live && info) setVersion(info.version);
		});
		return () => {
			live = false;
		};
	}, []);

	const checkForUpdate = useCallback(async () => {
		if (!PAGE_COMMIT) return;
		const info = await loadSiteVersion();
		if (!info) return;
		if (info.version) setVersion(info.version);
		if (hasNewerDeploy(PAGE_COMMIT, info.latestCommit) && dismissedRef.current !== info.latestCommit) {
			setNewCommit(info.latestCommit);
		}
	}, []);

	const dismissUpdate = useCallback(() => {
		if (newCommit) dismissedRef.current = newCommit;
		setNewCommit(null);
	}, [newCommit]);

	return {
		label: versionLabel(version, PAGE_COMMIT),
		updateReady: newCommit !== null,
		checkForUpdate,
		dismissUpdate,
	};
}

export type SiteVersionState = ReturnType<typeof useSiteVersion>;
