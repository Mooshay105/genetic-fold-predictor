import { Providers } from "@/app/components/providers";

export default function AppLayout({ children }: Readonly<{ children: React.ReactNode }>) {
	return <Providers dynamic>{children}</Providers>;
}
