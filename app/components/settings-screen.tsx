"use client";

import { OrganizationList, OrganizationProfile, SignInButton, UserProfile, useAuth } from "@clerk/nextjs";
import Link from "next/link";
import { ServerIcon, SlidersIcon } from "./icons";
import { OrgServersPanel } from "./org-servers-panel";
import { FoldServerPanel, PreferencesPanel } from "./settings-panels";
import { SiteHeader } from "./site-header";
import { button } from "./ui";

function BackToApp() {
	const { isSignedIn } = useAuth();
	return (
		<Link href={isSignedIn ? "/" : "/workbench"} className="rounded-lg px-2.5 py-1 hover:bg-line/10">
			Back to the workbench
		</Link>
	);
}

export function SettingsScreen() {
	const { isLoaded, isSignedIn } = useAuth();

	return (
		<div className="min-h-dvh flex flex-col">
			<SiteHeader actions={<BackToApp />} />
			<main className="flex-1 flex justify-center px-3 py-6">
				{!isLoaded ? (
					<p className="text-secondary-font-color">Loading...</p>
				) : isSignedIn ? (
					<UserProfile path="/settings" routing="path">
						<UserProfile.Page label="Preferences" url="preferences" labelIcon={<SlidersIcon />}>
							<PreferencesPanel />
						</UserProfile.Page>
						<UserProfile.Page label="Fold servers" url="fold-servers" labelIcon={<ServerIcon />}>
							<FoldServerPanel />
						</UserProfile.Page>
						<UserProfile.Page label="account" />
						<UserProfile.Page label="security" />
					</UserProfile>
				) : (
					<div className="w-full max-w-2xl flex flex-col gap-8">
						<div className="flex flex-col gap-2">
							<h1 className="text-3xl font-bold">Settings</h1>
							<p className="text-secondary-font-color">
								These settings are saved in this browser. Sign in to keep them on every device and to use your
								organization&apos;s fold-servers.
							</p>
							<SignInButton mode="modal">
								<button type="button" className={`${button} self-start`}>
									Sign in
								</button>
							</SignInButton>
						</div>
						<PreferencesPanel />
						<FoldServerPanel />
					</div>
				)}
			</main>
		</div>
	);
}

export function OrganizationScreen() {
	const { isLoaded, isSignedIn, orgId } = useAuth();

	return (
		<div className="min-h-dvh flex flex-col">
			<SiteHeader actions={<BackToApp />} />
			<main className="flex-1 flex justify-center px-3 py-6">
				{!isLoaded ? (
					<p className="text-secondary-font-color">Loading...</p>
				) : !isSignedIn ? (
					<div className="flex flex-col gap-3 items-start max-w-xl">
						<h1 className="text-3xl font-bold">Organization</h1>
						<p>Sign in to create or join an organization and share fold-servers with its members.</p>
						<SignInButton mode="modal">
							<button type="button" className={button}>
								Sign in
							</button>
						</SignInButton>
					</div>
				) : !orgId ? (
					<OrganizationList
						hidePersonal
						afterSelectOrganizationUrl="/organization/fold-servers"
						afterCreateOrganizationUrl="/organization/fold-servers"
					/>
				) : (
					<OrganizationProfile path="/organization" routing="path">
						<OrganizationProfile.Page label="Fold servers" url="fold-servers" labelIcon={<ServerIcon />}>
							<OrgServersPanel />
						</OrganizationProfile.Page>
						<OrganizationProfile.Page label="general" />
						<OrganizationProfile.Page label="members" />
					</OrganizationProfile>
				)}
			</main>
		</div>
	);
}
