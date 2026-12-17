import type { Metadata } from "next";
import { Marketing } from "@/app/components/marketing";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata: Metadata = publicPageMetadata("/");

export default function Home() {
	return <Marketing />;
}
