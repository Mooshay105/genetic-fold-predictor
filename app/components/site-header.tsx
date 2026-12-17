"use client";

import { OrganizationSwitcher, SignInButton, SignUpButton, UserButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useAccountDialogs } from "./account-dialogs";
import { Logo, ServerIcon, SlidersIcon } from "./icons";
import { FoldServerPanel, PreferencesPanel } from "./settings-panels";
import { button } from "./ui";

export function AccountControls({ signedOutSettings = true }: { signedOutSettings?: boolean }) {
	const { isLoaded, isSignedIn } = useAuth();
	const { openSettings } = useAccountDialogs();
	if (!isLoaded) return <span className="w-7 h-7" aria-hidden />;
	if (isSignedIn) {
		return (
			<>
				<OrganizationSwitcher
					hidePersonal
					afterSelectOrganizationUrl={() => window.location.pathname}
					afterCreateOrganizationUrl={() => window.location.pathname}
				/>
				<UserButton>
				<UserButton.UserProfilePage label="Preferences" url="preferences" labelIcon={<SlidersIcon />}>
					<PreferencesPanel />
				</UserButton.UserProfilePage>
				<UserButton.UserProfilePage label="Fold servers" url="fold-servers" labelIcon={<ServerIcon />}>
					<FoldServerPanel />
				</UserButton.UserProfilePage>
				<UserButton.UserProfilePage label="account" />
				<UserButton.UserProfilePage label="security" />
				</UserButton>
			</>
		);
	}
	return (
		<>
			{signedOutSettings && (
				<button type="button" onClick={() => openSettings()} className="rounded-lg px-2.5 py-1 hover:bg-line/10 cursor-pointer inline-flex items-center max-md:min-h-10">
					Settings
				</button>
			)}
			<SignInButton mode="modal">
				<button type="button" className="rounded-lg px-2.5 py-1 hover:bg-line/10 cursor-pointer inline-flex items-center max-md:min-h-10">
					Sign in
				</button>
			</SignInButton>
			<SignUpButton mode="modal">
				<button type="button" className={`${button} hidden sm:inline-block`}>
					Create account
				</button>
			</SignUpButton>
		</>
	);
}

export function SiteHeader({
	children,
	actions,
	home = "/",
}: {
	children?: React.ReactNode;
	actions?: React.ReactNode;
	home?: string;
}) {
	return (
		<header className="flex flex-row flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 pt-[max(0.5rem,env(safe-area-inset-top))] border-b-2 border-line">
			<Link href={home} className="flex flex-row items-center gap-2 font-bold text-lg mr-2" aria-label="Protein Fold Predictor home">
				<Logo />
				<span className="hidden sm:inline">Protein Fold Predictor</span>
			</Link>
			{children && <div className="order-last w-full -mx-1 md:order-none md:w-auto md:mx-0">{children}</div>}
			<div className="ml-auto flex flex-row flex-wrap items-center gap-2">
				{actions}
				<AccountControls />
			</div>
		</header>
	);
}
