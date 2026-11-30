"use client";

import { OrganizationList, SignInButton, useAuth, useClerk } from "@clerk/nextjs";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CrossIcon, ServerIcon, SlidersIcon } from "./icons";
import { OrgServersPanel } from "./org-servers-panel";
import { FoldServerPanel, PreferencesPanel } from "./settings-panels";
import { button } from "./ui";

/** Pages of the account settings that can be opened directly. */
export type SettingsPage = "preferences" | "fold-servers";

/** Custom page as Clerk's `customPages` option expects it. */
type ClerkCustomPage =
	| { label: string }
	| {
			label: string;
			url: string;
			mount: (el: HTMLDivElement) => void;
			unmount: (el?: HTMLDivElement) => void;
			mountIcon: (el: HTMLDivElement) => void;
			unmountIcon: (el?: HTMLDivElement) => void;
	  };

type Slot = "preferences" | "fold-servers" | "org-fold-servers";

type AccountDialogs = {
	openSettings: (page?: SettingsPage) => void;
	openOrganization: () => void;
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

const SLOT_CONTENT: Record<Slot, { icon: React.ReactNode; body: () => React.ReactNode }> = {
	preferences: { icon: <SlidersIcon />, body: () => <PreferencesPanel /> },
	"fold-servers": { icon: <ServerIcon />, body: () => <FoldServerPanel /> },
	"org-fold-servers": { icon: <ServerIcon />, body: () => <OrgServersPanel /> },
};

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

export function AccountDialogsProvider({ children }: { children: React.ReactNode }) {
	const [popup, setPopup] = useState<"settings" | "organizations" | null>(null);
	const [nodes, setNodes] = useState<Partial<Record<Slot, HTMLDivElement | null>>>({});
	const [icons, setIcons] = useState<Map<HTMLDivElement, Slot>>(new Map());
	const clerk = useClerk();
	const { isSignedIn, orgId } = useAuth();

	const pages = useMemo(() => {
		const page = (label: string, url: string, slot: Slot): ClerkCustomPage => ({
			label,
			url,
			mount: (el) => setNodes((prev) => ({ ...prev, [slot]: el })),
			unmount: () => setNodes((prev) => ({ ...prev, [slot]: null })),
			mountIcon: (el) => setIcons((prev) => new Map(prev).set(el, slot)),
			unmountIcon: (el) =>
				setIcons((prev) => {
					const next = new Map(prev);
					if (el) next.delete(el);
					return next;
				}),
		});
		return {
			user: [page("Preferences", "preferences", "preferences"), page("Fold servers", "fold-servers", "fold-servers"), { label: "account" }, { label: "security" }],
			organization: [page("Fold servers", "fold-servers", "org-fold-servers"), { label: "general" }, { label: "members" }],
		};
	}, []);

	const openSettings = useCallback(
		(page?: SettingsPage) => {
			if (!isSignedIn) {
				setPopup("settings");
				return;
			}
			clerk.closeOrganizationProfile();
			clerk.openUserProfile({ customPages: pages.user, __experimental_startPath: `/${page ?? "preferences"}` });
		},
		[clerk, isSignedIn, pages],
	);

	const openOrganization = useCallback(() => {
		if (!isSignedIn) {
			clerk.openSignIn();
			return;
		}
		if (!orgId) {
			setPopup("organizations");
			return;
		}
		clerk.closeUserProfile();
		clerk.openOrganizationProfile({ customPages: pages.organization, __experimental_startPath: "/fold-servers" });
	}, [clerk, isSignedIn, orgId, pages]);

	const close = useCallback(() => {
		setPopup(null);
		clerk.closeUserProfile();
		clerk.closeOrganizationProfile();
	}, [clerk]);

	return (
		<AccountDialogsContext.Provider
			value={{ openSettings, openOrganization, close }}
		>
			{children}
			{(Object.keys(SLOT_CONTENT) as Slot[]).map((slot) => {
				const node = nodes[slot];
				return node ? createPortal(SLOT_CONTENT[slot].body(), node, slot) : null;
			})}
			{Array.from(icons.entries()).map(([node, slot], index) => createPortal(SLOT_CONTENT[slot].icon, node, `icon-${index}`))}
			{popup === "settings" && (
				<Popup title="Settings" onClose={() => setPopup(null)}>
					<SignedOutSettings />
				</Popup>
			)}
			{popup === "organizations" && (
				<Popup title="Organizations" onClose={() => setPopup(null)}>
					<OrganizationList hidePersonal afterSelectOrganizationUrl={() => window.location.pathname} afterCreateOrganizationUrl={() => window.location.pathname} />
				</Popup>
			)}
		</AccountDialogsContext.Provider>
	);
}
