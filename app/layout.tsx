import { ClerkProvider } from "@clerk/nextjs";
import type { Metadata, Viewport } from "next";
import { cookies } from "next/headers";
import Script from "next/script";
import { AccountDialogsProvider } from "./components/account-dialogs";
import { AnalyticsProvider } from "./components/analytics";
import { FontProvider } from "./components/font";
import { CONSENT_COOKIE, parseConsent } from "@/utils/analytics";
import { DEFAULT_FONT, FONT_COOKIE, parseFont } from "@/utils/preferences";
import "./styles.css";

export const metadata: Metadata = {
	title: "Genetic Fold Predictor",
	description: "Predict and view the 3D structure of proteins, DNA and RNA with Boltz-2 and more models.",
};

export const viewport: Viewport = {
	viewportFit: "cover",
};

/** Clerk's sign-in and settings screens, drawn in the site's black and white and its chosen font. */
const CLERK_APPEARANCE = {
	variables: {
		colorBackground: "#121212",
		colorForeground: "#ededed",
		colorMutedForeground: "#b3b3b3",
		colorMuted: "#1b1b1b",
		colorPrimary: "#ededed",
		colorPrimaryForeground: "#121212",
		colorNeutral: "#ededed",
		colorInput: "#1b1b1b",
		colorInputForeground: "#ededed",
		colorRing: "#fffbeb",
		colorModalBackdrop: "rgba(0, 0, 0, 0.7)",
		fontFamily: "var(--app-font)",
		borderRadius: "0.5rem",
	},
	elements: {
		modalContent: { maxHeight: "calc(100dvh - 2rem)" },
		cardBox: { maxHeight: "calc(100dvh - 2rem)" },
	},
};

export default async function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	const jar = await cookies();
	const font = parseFont(jar.get(FONT_COOKIE)?.value) ?? DEFAULT_FONT;
	const consent = parseConsent(jar.get(CONSENT_COOKIE)?.value);

	return (
		<html lang="en" data-font={font}>
			<head>
				<link rel="preconnect" href="https://fonts.googleapis.com" />
				<link rel="preconnect" href="https://fonts.gstatic.com" />
				<link
					href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:ital,wght@0,400;0,700;1,400;1,700&family=Comic+Neue:ital,wght@0,300;0,400;0,700;1,300;1,400;1,700&family=Roboto:ital,wght@0,100..900;1,100..900&display=swap"
					rel="stylesheet"
				/>
			</head>
			<body className="text-font-color bg-background">
				<ClerkProvider appearance={CLERK_APPEARANCE} signInFallbackRedirectUrl="/" signUpFallbackRedirectUrl="/">
					<AnalyticsProvider initialConsent={consent}>
						<FontProvider initialFont={font}>
							<AccountDialogsProvider>{children}</AccountDialogsProvider>
						</FontProvider>
					</AnalyticsProvider>
				</ClerkProvider>
				<Script
					src="https://cdn.jsdelivr.net/npm/3dmol@2.5.5/build/3Dmol-min.js"
					integrity="sha384-OsczYbldvrHgslr9fFp/i4GiLSeuw9l+QIlv99ITw8soOwXcoGeflFMLg+CU/X1d"
					crossOrigin="anonymous"
					strategy="beforeInteractive"
				/>
			</body>
		</html>
	);
}
