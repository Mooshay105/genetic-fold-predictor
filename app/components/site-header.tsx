"use client";

import { SignInButton, SignUpButton, UserButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { HelixMark, PeopleIcon } from "./icons";
import { button } from "./ui";

export function AccountControls({ signedOutSettings = true }: { signedOutSettings?: boolean }) {
	const { isLoaded, isSignedIn } = useAuth();
	if (!isLoaded) return <span className="w-7 h-7" aria-hidden />;
	if (isSignedIn) {
		return (
			<UserButton userProfileMode="navigation" userProfileUrl="/settings">
				<UserButton.MenuItems>
					<UserButton.Link label="Organization" href="/organization" labelIcon={<PeopleIcon />} />
				</UserButton.MenuItems>
			</UserButton>
		);
	}
	return (
		<>
			{signedOutSettings && (
				<Link href="/settings" className="rounded-lg px-2.5 py-1 hover:bg-line/10">
					Settings
				</Link>
			)}
			<SignInButton mode="modal">
				<button type="button" className="rounded-lg px-2.5 py-1 hover:bg-line/10 cursor-pointer">
					Sign in
				</button>
			</SignInButton>
			<SignUpButton mode="modal">
				<button type="button" className={button}>
					Create account
				</button>
			</SignUpButton>
		</>
	);
}

export function SiteHeader({ children, actions }: { children?: React.ReactNode; actions?: React.ReactNode }) {
	return (
		<header className="flex flex-row flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 border-b-2 border-line">
			<Link href="/" className="flex flex-row items-center gap-2 font-bold text-lg mr-2" aria-label="Genetic Fold Predictor home">
				<HelixMark />
				<span className="hidden sm:inline">Genetic Fold Predictor</span>
			</Link>
			{children}
			<div className="ml-auto flex flex-row flex-wrap items-center gap-2">
				{actions}
				<AccountControls />
			</div>
		</header>
	);
}
