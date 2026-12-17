"use client";

import { SignInButton, useAuth, useClerk } from "@clerk/nextjs";
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CrossIcon, ServerIcon, SlidersIcon } from "./icons";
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

type Slot = "preferences" | "fold-servers";

type AccountDialogs = {
	openSettings: (page?: SettingsPage) => void;
	close: () => void;
};

const AccountDialogsContext = createContext<AccountDialogs>({
	openSettings: () => {},
	close: () => {},
});

export function useAccountDialogs() {
	return useContext(AccountDialogsContext);
}

const SLOT_CONTENT: Record<Slot, { icon: React.ReactNode; body: () => React.ReactNode }> = {
	preferences: { icon: <SlidersIcon />, body: () => <PreferencesPanel /> },
	"fold-servers": { icon: <ServerIcon />, body: () => <FoldServerPanel /> },
};

function Popup({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
	const panelRef = useRef<HTMLDivElement>(null);

	useEffect(() => {
		const previous = document.activeElement as HTMLElement | null;
		panelRef.current?.focus();
		const onKey = (event: KeyboardEvent) => {
			const panel = panelRef.current;
			if (!panel || document.querySelector(".cl-modalBackdrop, dialog[open]")) return;
			if (event.key === "Escape") onClose();
			if (event.key !== "Tab") return;
			const controls = Array.from(panel.querySelectorAll<HTMLElement>(
				'a[href], button, input, select, textarea, [tabindex]',
			)).filter((element) => element.tabIndex >= 0 && !element.matches(":disabled") && element.getClientRects().length);
			const first = controls[0];
			const last = controls.at(-1);
			const current = document.activeElement;
			if (!panel.contains(current) || current === panel || current === (event.shiftKey ? first : last)) {
				event.preventDefault();
				(event.shiftKey ? last : first)?.focus();
			}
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
			<div ref={panelRef} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} className="relative outline-none w-[min(44rem,calc(100vw-1rem))] max-w-full">
				<button
					type="button"
					onClick={onClose}
					aria-label={`Close ${title}`}
					className="absolute top-2 right-2 sm:-top-3 sm:-right-3 z-10 rounded-full p-1.5 max-md:min-h-10 max-md:min-w-10 inline-flex items-center justify-center bg-raised border-2 border-line hover:bg-line hover:text-background cursor-pointer"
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
		<div className="w-full rounded-2xl border-2 border-line bg-background p-5 flex flex-col gap-6">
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
	const [popup, setPopup] = useState<"settings" | null>(null);
	const [nodes, setNodes] = useState<Partial<Record<Slot, HTMLDivElement | null>>>({});
	const [icons, setIcons] = useState<Map<HTMLDivElement, Slot>>(new Map());
	const clerk = useClerk();
	const { isSignedIn } = useAuth();

	if (popup && isSignedIn) setPopup(null);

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
		};
	}, []);

	const openSettings = useCallback(
		(page?: SettingsPage) => {
			if (!isSignedIn) {
				setPopup("settings");
				return;
			}
			clerk.closeOrganizationProfile();
			clerk.openUserProfile({ customPages: pages.user, ...(page === "fold-servers" ? { __experimental_startPath: "/fold-servers" } : {}) });
		},
		[clerk, isSignedIn, pages],
	);

	const close = useCallback(() => {
		setPopup(null);
		clerk.closeUserProfile();
		clerk.closeOrganizationProfile();
	}, [clerk]);

	return (
		<AccountDialogsContext.Provider
			value={{ openSettings, close }}
		>
			{children}
			{(Object.keys(SLOT_CONTENT) as Slot[]).map((slot) => {
				const node = nodes[slot];
				return node ? createPortal(SLOT_CONTENT[slot].body(), node, slot) : null;
			})}
			{Array.from(icons.entries()).map(([node, slot], index) => createPortal(SLOT_CONTENT[slot].icon, node, `icon-${index}`))}
			{popup === "settings" && !isSignedIn && (
				<Popup title="Settings" onClose={close}>
					<SignedOutSettings />
				</Popup>
			)}
		</AccountDialogsContext.Provider>
	);
}
