"use client";

import { OrganizationList, OrganizationProfile, SignInButton, UserProfile, useAuth, useClerk } from "@clerk/nextjs";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { CrossIcon, ServerIcon, SlidersIcon } from "./icons";
import { OrgServersPanel } from "./org-servers-panel";
import { FoldServerPanel, PreferencesPanel } from "./settings-panels";
import { button } from "./ui";

/** Pages of the Settings popup that can be opened directly. */
export type SettingsPage = "preferences" | "fold-servers";

type Open = { kind: "settings"; page?: SettingsPage } | { kind: "organization"; page?: "fold-servers" } | null;

type AccountDialogs = {
	openSettings: (page?: SettingsPage) => void;
	openOrganization: (page?: "fold-servers") => void;
	close: () => void;
};

const AccountDialogsContext = createContext<AccountDialogs>({
	openSettings: () => {},
	openOrganization: () => {},
	close: () => {},
});

export function useAccountDialogs() {
	return useContext(AccountDialogsContext);
}

function setHash(page: string | undefined) {
	const base = `${window.location.pathname}${window.location.search}`;
	window.history.replaceState(window.history.state, "", page ? `${base}#/${page}` : base);
}

function Popup({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
	const panelRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const previous = document.activeElement as HTMLElement | null;
		panelRef.current?.focus();
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "Escape" && !document.querySelector(".cl-modalBackdrop")) onClose();
		};
		document.addEventListener("keydown", onKey);
		const overflow = document.body.style.overflow;
		document.body.style.overflow = "hidden";
		return () => {
			document.removeEventListener("keydown", onKey);
			document.body.style.overflow = overflow;
			previous?.focus();
		};
	}, [onClose]);

	return (
		<div
			className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-2 sm:p-6"
			onMouseDown={(event) => {
				if (event.target === event.currentTarget) onClose();
			}}
		>
			<div ref={panelRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="relative outline-none max-w-full">
				<button
					type="button"
					onClick={onClose}
					aria-label={`Close ${title}`}
					className="absolute -top-3 -right-3 z-10 rounded-full p-1.5 bg-raised border-2 border-line hover:bg-line hover:text-background cursor-pointer"
				>
					<CrossIcon />
				</button>
				<div className="max-h-[calc(100dvh-1rem)] sm:max-h-[calc(100dvh-3rem)] overflow-y-auto rounded-2xl">{children}</div>
			</div>
		</div>
	);
}

function SignedOutSettings() {
	return (
		<div className="w-[min(44rem,calc(100vw-1rem))] rounded-2xl border-2 border-line bg-background p-5 flex flex-col gap-6">
			<div className="flex flex-col gap-2">
				<h1 className="text-2xl font-bold">Settings</h1>
				<p className="text-secondary-font-color">
					These are saved in this browser. Sign in to keep them on every device and to use your organization&apos;s
					fold-servers.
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
	);
}

function SettingsContent() {
	const { isSignedIn } = useAuth();
	if (!isSignedIn) return <SignedOutSettings />;
	return (
		<UserProfile routing="hash">
			<UserProfile.Page label="Preferences" url="preferences" labelIcon={<SlidersIcon />}>
				<PreferencesPanel />
			</UserProfile.Page>
			<UserProfile.Page label="Fold servers" url="fold-servers" labelIcon={<ServerIcon />}>
				<FoldServerPanel />
			</UserProfile.Page>
			<UserProfile.Page label="account" />
			<UserProfile.Page label="security" />
		</UserProfile>
	);
}

function OrganizationContent() {
	const { isSignedIn, orgId } = useAuth();
	if (!isSignedIn) {
		return (
			<div className="w-[min(32rem,calc(100vw-1rem))] rounded-2xl border-2 border-line bg-background p-5 flex flex-col gap-3 items-start">
				<h1 className="text-2xl font-bold">Organization</h1>
				<p>Sign in to create or join an organization and share fold-servers with its members.</p>
				<SignInButton mode="modal">
					<button type="button" className={button}>
						Sign in
					</button>
				</SignInButton>
			</div>
		);
	}
	if (!orgId) return <OrganizationList hidePersonal afterSelectOrganizationUrl={() => window.location.pathname} afterCreateOrganizationUrl={() => window.location.pathname} />;
	return (
		<OrganizationProfile routing="hash">
			<OrganizationProfile.Page label="Fold servers" url="fold-servers" labelIcon={<ServerIcon />}>
				<OrgServersPanel />
			</OrganizationProfile.Page>
			<OrganizationProfile.Page label="general" />
			<OrganizationProfile.Page label="members" />
		</OrganizationProfile>
	);
}

export function AccountDialogsProvider({ children }: { children: React.ReactNode }) {
	const [open, setOpen] = useState<Open>(null);
	const clerk = useClerk();

	const openSettings = useCallback(
		(page?: SettingsPage) => {
			clerk.closeUserProfile();
			clerk.closeOrganizationProfile();
			setHash(page);
			setOpen({ kind: "settings", page });
		},
		[clerk],
	);

	const openOrganization = useCallback(
		(page?: "fold-servers") => {
			clerk.closeUserProfile();
			clerk.closeOrganizationProfile();
			setHash(page);
			setOpen({ kind: "organization", page });
		},
		[clerk],
	);

	const close = useCallback(() => {
		setHash(undefined);
		setOpen(null);
	}, []);

	return (
		<AccountDialogsContext.Provider value={{ openSettings, openOrganization, close }}>
			{children}
			{open?.kind === "settings" && (
				<Popup key={`settings:${open.page ?? ""}`} title="Settings" onClose={close}>
					<SettingsContent />
				</Popup>
			)}
			{open?.kind === "organization" && (
				<Popup key={`organization:${open.page ?? ""}`} title="Organization" onClose={close}>
					<OrganizationContent />
				</Popup>
			)}
		</AccountDialogsContext.Provider>
	);
}
