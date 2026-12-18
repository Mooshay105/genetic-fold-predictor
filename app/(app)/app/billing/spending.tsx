"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useDisplayCurrency } from "@/app/components/display-currency";
import { control, primaryButton } from "@/app/components/ui";
import { saveUsageCap } from "@/utils/billing-actions";
import { displayPrice, PRO_MONTHLY_USD } from "@/utils/pricing-currency";
import { estimateUsage, hourlyMills, usdCents, type UsageSummary } from "@/utils/usage-price";

type Props = { orgId: string; budget?: UsageSummary | null; test: boolean };

export function Spending({ orgId, budget, test }: Props) {
	const router = useRouter();
	const { estimate, controls } = useDisplayCurrency();
	const [input, setInput] = useState(((budget?.cap ?? 0) / 100).toFixed(2));
	const [hourly, setHourly] = useState("2.00");
	const [minutes, setMinutes] = useState("30");
	const [saving, setSaving] = useState(false);
	const [message, setMessage] = useState("");
	const cap = usdCents(input);
	const base = PRO_MONTHLY_USD * 100;
	const quote = estimateUsage(hourlyMills(hourly) ?? 0, /^\d{1,4}$/.test(minutes) ? Number(minutes) : 0);

	function money(cents: number) {
		const usd = displayPrice(cents / 100, "USD", null, "en-US");
		const local = estimate(cents / 100);
		return local ? `${usd} (about ${local})` : usd;
	}

	async function save(event: React.FormEvent) {
		event.preventDefault();
		setSaving(true);
		setMessage("");
		try {
			const result = await saveUsageCap(orgId, input);
			setMessage(result.message);
			if (result.ok) router.refresh();
		} catch {
			setMessage("Refresh billing to check whether your cap was saved.");
		} finally {
			setSaving(false);
		}
	}

	return (
		<div className="flex flex-col gap-5 border-t border-line/30 pt-5">
			<div className="flex flex-col gap-2">
				<h2 className="text-xl font-bold">Monthly usage cap</h2>
				<p>Includes the 50% markup. The monthly fee of {money(base)} and any tax are separate.</p>
				{controls}
			</div>
			{budget === undefined ? (
				<p>Once Pro is active, an administrator can set a usage cap. It starts at USD 0.00.</p>
			) : budget === null ? (
				<p role="alert">We can’t check usage right now. New usage is blocked. Please try again later or contact support.</p>
			) : (
				<>
					<div className="rounded-xl bg-raised p-4 tabular-nums">
						<p className="text-sm text-secondary-font-color">Available until {new Date(budget.end * 1000).toISOString().slice(0, 16).replace("T", " ")} (UTC)</p>
						<p className="my-1 text-2xl font-bold">{money(budget.remaining)}</p>
						{budget.cap > 0 && <progress className="w-full accent-sky-400" aria-label="Usage and holds against the cap" max={budget.cap} value={Math.min(budget.cap, budget.held + budget.reported)} />}
						<dl className="mt-2 flex flex-col gap-1">
							{([["Saved cap", budget.cap], ["Reported usage", budget.reported], ["Held or pending", budget.held]] as const).map(([label, cents]) => (
								<div key={label} className="flex flex-wrap justify-between gap-x-4"><dt>{label}</dt><dd>{money(cents)}</dd></div>
							))}
						</dl>
						{test && <p className="mt-3 text-sm">Only samples recorded through this cap are shown. Allow USD 1.50 for the daily test.</p>}
					</div>
					<form onSubmit={save} className="flex flex-col gap-2">
						<label htmlFor="cap" className="font-bold">Recurring cap in USD</label>
						<div className="flex flex-wrap gap-2">
							<input id="cap" inputMode="decimal" className={control + " min-w-0 flex-1"} value={input} disabled={saving}
								onChange={event => { setInput(event.target.value); setMessage(""); }} />
							<button className={primaryButton} disabled={saving || cap === null || cap === budget.cap}>{saving ? "Saving…" : "Save cap"}</button>
						</div>
						<p className="text-sm text-secondary-font-color">Set zero to pause usage. Lowering the cap keeps existing charges and holds.</p>
						<p aria-live="polite">{cap === null ? "Enter a positive USD amount or zero with up to two decimal places." :
							"Maximum this period with this cap, before tax · " + money(base + Math.max(cap, budget.held + budget.reported))}</p>
						{message && <p role="status">{message}</p>}
					</form>
				</>
			)}
			<details className="border-t border-line/30 pt-4">
				<summary className="cursor-pointer font-bold">Estimate a hosted charge</summary>
				<p className="my-3">Illustrative rates only. This calculator never starts a prediction or sends a charge.</p>
				<div className="grid gap-3 sm:grid-cols-2">
					<label className="flex min-w-0 flex-col gap-1">Hourly cost in USD
						<input className={control} inputMode="decimal" value={hourly} onChange={e => setHourly(e.target.value)} />
					</label>
					<label className="flex min-w-0 flex-col gap-1">Billed minutes
						<input className={control} inputMode="numeric" value={minutes} onChange={e => setMinutes(e.target.value)} />
					</label>
				</div>
				<p className="mt-3 font-bold" aria-live="polite">
					{quote === null ? "Enter a positive hourly cost with up to three decimal places and 1–1,440 whole minutes." : "Including markup, before tax · " + money(quote)}
				</p>
				{budget && quote !== null && quote > budget.remaining && <p className="text-amber-200">This exceeds your remaining cap.</p>}
			</details>
		</div>
	);
}
