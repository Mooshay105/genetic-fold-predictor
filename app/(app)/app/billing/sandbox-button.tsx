"use client";

import { useState } from "react";
import { primaryButton } from "@/app/components/ui";
import { sendSandboxSample, startSandboxCheckout } from "@/utils/sandbox-actions";

export function SandboxButton({ orgId, active }: { orgId: string; active: boolean }) {
	const [busy, setBusy] = useState(false);
	const [message, setMessage] = useState("");
	const [sent, setSent] = useState(false);

	async function submit() {
		setBusy(true);
		setMessage("");
		try {
			if (active) {
				const result = await sendSandboxSample(orgId);
				setMessage(result.message);
				setSent(result.ok);
			} else {
				const result = await startSandboxCheckout(orgId);
				if (result.ok) window.location.assign(result.url);
				else setMessage(result.message);
			}
		} catch {
			setMessage("Check your connection and refresh the billing status.");
		} finally {
			setBusy(false);
		}
	}

	return (
		<>
			<button type="button" className={primaryButton} disabled={busy || sent} onClick={submit}>
				{busy ? "Checking…" : active ? "Simulate USD 1.50 usage" : "Open test checkout"}
			</button>
			{message && <p role="status">{message}</p>}
		</>
	);
}
