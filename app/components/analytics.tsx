"use client";

import { useUser } from "@clerk/nextjs";
import Link from "next/link";
import type { PostHog } from "posthog-js";
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { button, primaryButton } from "./ui";
import { useHydrated } from "./use-hydrated";
import { CONSENT_COOKIE, Consent, POSTHOG_HOST, consentCookie, parseConsent, resolveConsent } from "@/utils/analytics";
import { pageEvent } from "@/utils/analytics-page";
import { readCookie } from "@/utils/cookies";

const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;

type AnalyticsContextValue = {
	enabled: boolean;
	ready: boolean;
	consent: Consent | null;
	setConsent: (consent: Consent) => Promise<void>;
};

const AnalyticsContext = createContext<AnalyticsContextValue>({ enabled: false, ready: false, consent: null, setConsent: async () => {} });

export function useAnalytics() {
	return useContext(AnalyticsContext);
}

const ignoreChanges = () => () => {};
const cookieConsent = () => parseConsent(readCookie(document.cookie, CONSENT_COOKIE));
const serverConsent = () => null;

export function AnalyticsProvider({ children }: { children: React.ReactNode }) {
	const { user, isLoaded: clerkLoaded } = useUser();
	const hydrated = useHydrated();
	const isLoaded = clerkLoaded && hydrated;
	const savedConsent = useSyncExternalStore(ignoreChanges, cookieConsent, serverConsent);
	const [guestChoice, setGuestConsent] = useState<Consent | null>(null);
	const guestConsent = guestChoice ?? savedConsent;
	const [chosen, setChosen] = useState<{ owner: string | null; value: Consent } | null>(null);
	const [account, setAccount] = useState<string | null>(null);
	if (isLoaded && (user?.id ?? null) !== account) {
		setAccount(user?.id ?? null);
		if (chosen) setChosen(null);
	}
	const saved = user ? parseConsent((user.unsafeMetadata as Record<string, unknown>).analytics) : null;
	const consent = resolveConsent(user?.id ?? null, saved, guestConsent, chosen);
	if (user && consent === "denied" && guestConsent !== "denied") setGuestConsent("denied");
	const posthogRef = useRef<PostHog | null>(null);
	const loadRef = useRef<Promise<PostHog | null> | null>(null);
	const started = useRef(false);
	const identified = useRef<string | null>(null);
	const userId = user?.id ?? null;

	useEffect(() => {
		if (!POSTHOG_KEY || !isLoaded) return;
		const key = POSTHOG_KEY;
		const sync = (posthog: PostHog) => {
			if (!started.current) {
				started.current = true;
				posthog.init(key, {
					api_host: POSTHOG_HOST,
					cookieless_mode: "on_reject",
					opt_out_capturing_by_default: true,
					person_profiles: "identified_only",
					capture_pageview: "history_change",
					save_referrer: false,
					store_google: false,
					before_send: event => pageEvent(event, window.location),
					capture_pageleave: false,
					autocapture: false,
					rageclick: false,
					capture_dead_clicks: false,
					capture_heatmaps: false,
					capture_exceptions: false,
					capture_performance: false,
					disable_session_recording: true,
					disable_surveys: true,
					disable_product_tours: true,
					disable_conversations: true,
					disable_web_experiments: true,
					disable_external_dependency_loading: true,
					advanced_disable_flags: true,
				});
			}
			const previous = identified.current ?? posthog.get_property("$user_id");
			if (consent === "granted") {
				if (previous && previous !== userId) {
					posthog.reset();
					identified.current = null;
				}
				posthog.opt_in_capturing({ captureEventName: false });
				if (userId && identified.current !== userId) {
					posthog.identify(userId);
					identified.current = userId;
				}
			} else {
				if (previous || posthog.has_opted_in_capturing()) {
					posthog.opt_out_capturing();
					posthog.clear_opt_in_out_capturing();
					identified.current = null;
				}
			}
		};

		if (posthogRef.current) {
			sync(posthogRef.current);
			return;
		}

		let active = true;
		const pending =
			loadRef.current ??
			(loadRef.current = import("posthog-js").then(
				(mod) => {
					posthogRef.current = mod.default;
					loadRef.current = null;
					return mod.default;
				},
				() => {
					loadRef.current = null;
					return null;
				},
			));
		void pending.then((client) => {
			if (!active || !client) return;
			sync(client);
		});

		return () => {
			active = false;
		};
	}, [consent, userId, isLoaded]);

	useEffect(() => {
		if (isLoaded && consent && (!userId || consent === "denied")) document.cookie = consentCookie(consent);
	}, [consent, isLoaded, userId]);

	const setConsent = useCallback(
		async (next: Consent) => {
			if (!user) {
				setGuestConsent(next);
				return;
			}
			setChosen({ owner: user.id, value: next });
			await user.updateMetadata({ unsafeMetadata: { analytics: next } });
		},
		[user],
	);

	const enabled = Boolean(POSTHOG_KEY);

	return (
		<AnalyticsContext.Provider value={{ enabled, ready: isLoaded, consent, setConsent }}>
			{children}
			{enabled && isLoaded && consent === null && <ConsentBanner onChoose={setConsent} />}
		</AnalyticsContext.Provider>
	);
}

function ConsentBanner({ onChoose }: { onChoose: (consent: Consent) => Promise<void> }) {
	const choose = (consent: Consent) => {
		onChoose(consent).catch(() => {});
	};
	return (
		<div
			role="region"
			aria-label="Cookie consent"
			className="fixed inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:right-4 sm:bottom-4 sm:max-w-md z-40 max-h-[80dvh] overflow-y-auto rounded-2xl border-2 border-line bg-background p-3 sm:p-4 flex flex-col gap-2 sm:gap-3 text-sm sm:text-base shadow-lg"
		>
			<p>
				Can we count your visits? With your OK, PostHog sets a cookie so we can tell how many people use the site and, if you
				are signed in, links your visits to your account id. Nothing you fold is sent. If you say no, we only count anonymous
				page views with no cookies.{" "}
				<Link href="/privacy" className="underline">
					Privacy policy
				</Link>
			</p>
			<div className="flex flex-row flex-wrap gap-2">
				<button type="button" onClick={() => choose("granted")} className={primaryButton}>
					Accept
				</button>
				<button type="button" onClick={() => choose("denied")} className={button}>
					Decline
				</button>
			</div>
		</div>
	);
}

export function ConsentChoice() {
	const { enabled, ready, consent, setConsent } = useAnalytics();
	const group = useId();
	const [message, setMessage] = useState("");
	if (!enabled) return <p className="text-secondary-font-color">Analytics are not turned on for this copy of the site.</p>;
	const choose = (next: Consent) => {
		setMessage("");
		setConsent(next).catch(() => setMessage("Applied for this visit. Could not save it to your account."));
	};
	return (
		<div className="flex flex-col gap-2">
			<div role="radiogroup" aria-label="Usage analytics" className="flex flex-row flex-wrap gap-2">
				{(
					[
						["granted", "Allow analytics cookies"],
						["denied", "Anonymous page views only"],
					] as [Consent, string][]
				).map(([value, label]) => (
					<label
						key={value}
						className={`flex items-center gap-2 rounded-xl border-2 px-3 py-1.5 cursor-pointer has-disabled:cursor-wait has-disabled:opacity-60 ${
							consent === value ? "border-line bg-line/10" : "border-line/30 hover:border-line/70"
						}`}
					>
						<input type="radio" name={group} value={value} checked={consent === value} disabled={!ready} onChange={() => choose(value)} />
						{label}
					</label>
				))}
			</div>
			{message && (
				<p role="alert" className="text-red-400">
					{message}
				</p>
			)}
		</div>
	);
}
