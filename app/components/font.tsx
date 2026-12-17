"use client";

import { useUser } from "@clerk/nextjs";
import { createContext, useCallback, useContext, useEffect, useState, useSyncExternalStore } from "react";
import { useHydrated } from "./use-hydrated";
import { readCookie } from "@/utils/cookies";
import { DEFAULT_FONT, FONT_COOKIE, Font, parseFont, readPreferences } from "@/utils/preferences";

type FontContextValue = { font: Font; setFont: (font: Font) => Promise<void> };

const FontContext = createContext<FontContextValue>({ font: DEFAULT_FONT, setFont: async () => {} });

const ignoreChanges = () => () => {};
const cookieFont = () => parseFont(readCookie(document.cookie, FONT_COOKIE)) ?? DEFAULT_FONT;
const serverFont = () => DEFAULT_FONT;

export function FontProvider({ children }: { children: React.ReactNode }) {
	const { user } = useUser();
	const hydrated = useHydrated();
	const savedFont = useSyncExternalStore(ignoreChanges, cookieFont, serverFont);
	const [guestChoice, setGuestFont] = useState<Font | null>(null);
	const guestFont = guestChoice ?? savedFont;
	const [chosen, setChosen] = useState<{ owner: string; value: Font } | null>(null);
	const saved = user ? readPreferences(user.unsafeMetadata).font : null;
	const font = chosen && chosen.owner === user?.id ? chosen.value : saved ?? guestFont;

	useEffect(() => {
		if (!hydrated) return;
		document.documentElement.dataset.font = font;
		document.cookie = `${FONT_COOKIE}=${font}; path=/; max-age=31536000; samesite=lax`;
	}, [font, hydrated]);

	const setFont = useCallback(
		async (next: Font) => {
			if (!user) {
				setGuestFont(next);
				return;
			}
			setChosen({ owner: user.id, value: next });
			await user.updateMetadata({ unsafeMetadata: { font: next } });
		},
		[user],
	);

	return <FontContext.Provider value={{ font, setFont }}>{children}</FontContext.Provider>;
}

export function useFont() {
	return useContext(FontContext);
}
