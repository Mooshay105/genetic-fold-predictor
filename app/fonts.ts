import { Atkinson_Hyperlegible, Comic_Neue, Roboto } from "next/font/google";

/** The default typeface, preloaded on every page. */
const comic = Comic_Neue({
	subsets: ["latin"],
	weight: ["300", "400", "700"],
	style: ["normal", "italic"],
	variable: "--font-comic",
	display: "swap",
});

/** The low-vision typeface, fetched only when someone picks it. */
const legible = Atkinson_Hyperlegible({
	subsets: ["latin"],
	weight: ["400", "700"],
	style: ["normal", "italic"],
	variable: "--font-legible",
	display: "swap",
	preload: false,
});

/** The compact sans-serif, fetched only when someone picks it. */
const roboto = Roboto({
	subsets: ["latin"],
	style: ["normal", "italic"],
	variable: "--font-roboto",
	display: "swap",
	preload: false,
});

/** Class names that define each typeface's CSS variable on `<html>`. */
export const FONT_VARIABLES = [comic.variable, legible.variable, roboto.variable].join(" ");
