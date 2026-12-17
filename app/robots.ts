import type { MetadataRoute } from "next";
import { robotsRules } from "@/utils/site-url";

export default function robots(): MetadataRoute.Robots {
	return robotsRules();
}
