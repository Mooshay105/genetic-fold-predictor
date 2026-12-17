import type { MetadataRoute } from "next";
import { SITEMAP_PATHS, siteUrl } from "@/utils/site-url";

export default function sitemap(): MetadataRoute.Sitemap {
	const base = siteUrl();
	return SITEMAP_PATHS.map((path) => ({ url: new URL(path, base).href, changeFrequency: "monthly" as const, priority: path === "/" ? 1 : 0.6 }));
}
