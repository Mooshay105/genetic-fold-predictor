"use client";

import { useUser } from "@clerk/nextjs";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { DEFAULT_FONT, FONT_COOKIE, Font, readPreferences } from "@/utils/preferences";

type FontContextValue = { font: Font; setFont: (font: Font) => Promise<void> };

const FontContext = createContext<FontContextValue>({ font: DEFAULT_FONT, setFont: async () => {} });

export function FontProvider({ initialFont, children }: { initialFont: Font; children: React.ReactNode }) {
	const { user } = useUser();
	const [chosen, setChosen] = useState<Font | null>(null);
	const font = chosen ?? (user ? readPreferences(user.unsafeMetadata).font : null) ?? initialFont;

	useEffect(() => {
		document.documentElement.dataset.font = font;
		document.cookie = `${FONT_COOKIE}=${font}; path=/; max-age=31536000; samesite=lax`;
	}, [font]);

	const setFont = useCallback(
		async (next: Font) => {
			setChosen(next);
			if (user) await user.update({ unsafeMetadata: { ...user.unsafeMetadata, font: next } });
		},
		[user],
	);

	return <FontContext.Provider value={{ font, setFont }}>{children}</FontContext.Provider>;
}

export function useFont() {
	return useContext(FontContext);
}
