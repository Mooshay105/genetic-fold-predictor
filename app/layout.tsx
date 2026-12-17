import type { Metadata, Viewport } from "next";
import { FONT_VARIABLES } from "./fonts";
import { FONT_SCRIPT } from "@/utils/csp";
import { SITE_DESCRIPTION, SITE_NAME, siteUrl } from "@/utils/site-url";
import "./styles.css";

export const metadata: Metadata = {
	metadataBase: siteUrl(),
	title: SITE_NAME,
	description: SITE_DESCRIPTION,
	applicationName: SITE_NAME,
	openGraph: { siteName: SITE_NAME, type: "website", description: SITE_DESCRIPTION },
};

export const viewport: Viewport = {
	viewportFit: "cover",
};

export default function RootLayout({
	children,
}: Readonly<{
	children: React.ReactNode;
}>) {
	return (
		<html lang="en" className={FONT_VARIABLES} suppressHydrationWarning>
			<head>
				<script dangerouslySetInnerHTML={{ __html: FONT_SCRIPT }} />
			</head>
			<body className="text-font-color bg-background">{children}</body>
		</html>
	);
}
