"use client";

import { SignInButton, UserButton, useAuth } from "@clerk/nextjs";
import Link from "next/link";

export function AccountLinks({ linkClassName }: { linkClassName: string }) {
	const { isLoaded, isSignedIn } = useAuth();
	if (!isLoaded) return null;
	if (!isSignedIn) {
		return (
			<SignInButton mode="modal">
				<button type="button" className={linkClassName}>
					Sign in
				</button>
			</SignInButton>
		);
	}
	return (
		<>
			<Link href="/settings" className={linkClassName}>
				Settings
			</Link>
			<UserButton />
		</>
	);
}
