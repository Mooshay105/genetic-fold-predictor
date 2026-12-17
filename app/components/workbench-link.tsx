"use client";

import { SignInButton, useAuth, useClerk } from "@clerk/nextjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef } from "react";
import { APP_PATH } from "@/utils/site-url";
import { parseCourse } from "@/utils/tour";
import { primaryButton, quietLink } from "./ui";
import { Logo } from "./icons";

export function WorkbenchLink({ children, className }: { children: React.ReactNode; className: string }) {
	const { isLoaded, isSignedIn } = useAuth();
	if (isSignedIn) return <Link href={APP_PATH} className={className}>{children}</Link>;
	return (
		<SignInButton mode="modal" forceRedirectUrl={APP_PATH} signUpForceRedirectUrl={APP_PATH}>
			<button type="button" disabled={!isLoaded} className={className}>{children}</button>
		</SignInButton>
	);
}

export function WorkbenchSignIn() {
	const { isLoaded, isSignedIn } = useAuth();
	const clerk = useClerk();
	const router = useRouter();
	const opened = useRef(false);
	const signIn = useCallback(() => {
		const course = parseCourse(new URLSearchParams(window.location.search).get("tour"));
		const destination = course ? APP_PATH + "?tour=" + course : APP_PATH;
		clerk.openSignIn({ forceRedirectUrl: destination, signUpForceRedirectUrl: destination });
	}, [clerk]);

	useEffect(() => {
		if (!isLoaded) return;
		if (isSignedIn) {
			router.refresh();
			return;
		}
		if (opened.current) return;
		opened.current = true;
		signIn();
	}, [isLoaded, isSignedIn, router, signIn]);

	return (
		<main className="min-h-dvh flex flex-col items-center justify-center gap-5 p-6 text-center">
			<Logo size={64} />
			<h1 className="text-3xl font-bold">Sign in to open the workbench</h1>
			<button type="button" disabled={!isLoaded} className={primaryButton} onClick={signIn}>
				Sign in
			</button>
			<Link className={quietLink} href="/">Back to Protein Fold Predictor</Link>
		</main>
	);
}
