import { Providers } from "@/app/components/providers";

export default function MarketingLayout({ children }: Readonly<{ children: React.ReactNode }>) {
	return <Providers>{children}</Providers>;
}
