"use client";

import { useUser } from "@clerk/nextjs";
import Link from "next/link";
import posthog from "posthog-js";
import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { button, primaryButton } from "./ui";
import { Consent, POSTHOG_HOST, consentCookie, parseConsent } from "@/utils/analytics";

const POSTHOG_KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY;

type AnalyticsContextValue = {
	enabled: boolean;
	consent: Consent | null;
	setConsent: (consent: Consent) => Promise<void>;
};

const AnalyticsContext = createContext<AnalyticsContextValue>({ enabled: false, consent: null, setConsent: async () => {} });

export function useAnalytics() {
	return useContext(AnalyticsContext);
}

export function AnalyticsProvider({ initialConsent, children }: { initialConsent: Consent | null; children: React.ReactNode }) {
	const { user, isLoaded } = useUser();
	const [chosen, setChosen] = useState<Consent | null>(null);
	const saved = user ? parseConsent((user.unsafeMetadata as Record<string, unknown>).analytics) : null;
	const consent = chosen ?? saved ?? initialConsent;
	const started = useRef(false);
	const identified = useRef<string | null>(null);
	const userId = user?.id ?? null;

	useEffect(() => {
		if (!POSTHOG_KEY || !isLoaded) return;
		if (!started.current) {
			started.current = true;
			posthog.init(POSTHOG_KEY, {
				api_host: POSTHOG_HOST,
				cookieless_mode: "on_reject",
				opt_out_capturing_by_default: consent !== "granted",
				person_profiles: "identified_only",
				capture_pageview: "history_change",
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
		if (consent === "granted") {
			if (identified.current && identified.current !== userId) {
				posthog.reset();
				identified.current = null;
			}
			posthog.opt_in_capturing({ captureEventName: false });
			if (userId && identified.current !== userId) {
				posthog.identify(userId);
				identified.current = userId;
			}
		} else {
			if (identified.current) {
				posthog.reset();
				identified.current = null;
			}
			if (consent === "denied") posthog.opt_out_capturing();
		}
	}, [consent, userId, isLoaded]);

	useEffect(() => {
		if (consent) document.cookie = consentCookie(consent);
	}, [consent]);

	const setConsent = useCallback(
		async (next: Consent) => {
			setChosen(next);
			if (user) await user.updateMetadata({ unsafeMetadata: { analytics: next } });
		},
		[user],
	);

	const enabled = Boolean(POSTHOG_KEY);

	return (
		<AnalyticsContext.Provider value={{ enabled, consent, setConsent }}>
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
			className="fixed inset-x-2 bottom-[max(0.5rem,env(safe-area-inset-bottom))] sm:inset-x-auto sm:right-4 sm:bottom-4 sm:max-w-md z-40 rounded-2xl border-2 border-line bg-background p-3 sm:p-4 flex flex-col gap-2 sm:gap-3 text-sm sm:text-base shadow-lg"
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
	const { enabled, consent, setConsent } = useAnalytics();
	const [message, setMessage] = useState("");
	if (!enabled) return <p className="text-secondary-font-color">Analytics are not turned on for this copy of the site.</p>;
	const choose = (next: Consent) => {
		setMessage("");
		setConsent(next).catch(() => setMessage("Saved in this browser, but could not save it to your account."));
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
					<button
						key={value}
						type="button"
						role="radio"
						aria-checked={consent === value}
						onClick={() => choose(value)}
						className={`rounded-xl border-2 px-3 py-1.5 cursor-pointer ${
							consent === value ? "border-line bg-line/10" : "border-line/30 hover:border-line/70"
						}`}
					>
						{label}
					</button>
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
