"use client";

import { OrganizationSwitcher, SignInButton, SignUpButton, UserButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { useAccountDialogs } from "./account-dialogs";
import { Logo, PeopleIcon, ServerIcon, SlidersIcon } from "./icons";
import { OrgServersPanel } from "./org-servers-panel";
import { FoldServerPanel, PreferencesPanel } from "./settings-panels";
import { button } from "./ui";

export function AccountControls({ signedOutSettings = true }: { signedOutSettings?: boolean }) {
	const { isLoaded, isSignedIn } = useAuth();
	const { openSettings, openOrganization } = useAccountDialogs();
	if (!isLoaded) return <span className="w-7 h-7" aria-hidden />;
	if (isSignedIn) {
		return (
			<>
				<OrganizationSwitcher
					hidePersonal
					afterSelectOrganizationUrl={() => window.location.pathname}
					afterCreateOrganizationUrl={() => window.location.pathname}
				>
					<OrganizationSwitcher.OrganizationProfilePage label="Fold servers" url="fold-servers" labelIcon={<ServerIcon />}>
						<OrgServersPanel />
					</OrganizationSwitcher.OrganizationProfilePage>
					<OrganizationSwitcher.OrganizationProfilePage label="general" />
					<OrganizationSwitcher.OrganizationProfilePage label="members" />
				</OrganizationSwitcher>
				<UserButton>
				<UserButton.UserProfilePage label="Preferences" url="preferences" labelIcon={<SlidersIcon />}>
					<PreferencesPanel />
				</UserButton.UserProfilePage>
				<UserButton.UserProfilePage label="Fold servers" url="fold-servers" labelIcon={<ServerIcon />}>
					<FoldServerPanel />
				</UserButton.UserProfilePage>
				<UserButton.UserProfilePage label="account" />
				<UserButton.UserProfilePage label="security" />
				<UserButton.MenuItems>
					<UserButton.Action label="Organization" labelIcon={<PeopleIcon />} onClick={openOrganization} />
				</UserButton.MenuItems>
				</UserButton>
			</>
		);
	}
	return (
		<>
			{signedOutSettings && (
				<button type="button" onClick={() => openSettings()} className="rounded-lg px-2.5 py-1 hover:bg-line/10 cursor-pointer">
					Settings
				</button>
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
		<header className="flex flex-row flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 border-b-2 border-line">
			<Link href={home} className="flex flex-row items-center gap-2 font-bold text-lg mr-2" aria-label="Genetic Fold Predictor home">
				<Logo />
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
