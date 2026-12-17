import { ClerkProvider } from "@clerk/nextjs";
import { AccountDialogsProvider } from "./account-dialogs";
import { AnalyticsProvider } from "./analytics";
import { FontProvider } from "./font";
import { APP_PATH } from "@/utils/site-url";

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

/** Props for the shared providers. */
type ProvidersProps = {
	/** Render Clerk per request so it can read the session and the CSP nonce; leave off for static pages. */
	dynamic?: boolean;
	/** The page. */
	children: React.ReactNode;
};

export function Providers({ dynamic = false, children }: ProvidersProps) {
	return (
		<ClerkProvider dynamic={dynamic} appearance={CLERK_APPEARANCE} signInFallbackRedirectUrl={APP_PATH} signUpFallbackRedirectUrl={APP_PATH}>
			<AnalyticsProvider>
				<FontProvider>
					<AccountDialogsProvider>{children}</AccountDialogsProvider>
				</FontProvider>
			</AnalyticsProvider>
		</ClerkProvider>
	);
}
