import type { Metadata } from "next";
import { pageMetadata } from "@/utils/site-url";
import { ConsentChoice } from "../components/analytics";
import { PageShell } from "../components/page-shell";

export const metadata: Metadata = pageMetadata("/privacy", "Privacy");

/** Date the policy below last changed. */
const UPDATED = "2 December 2026";

/** Where people can reach the person who runs the site. */
const CONTACT_EMAIL = "malcolm@malcolmjh.com";

/** The repository's issue tracker, the other way to get in touch. */
const ISSUES_URL = "https://github.com/Mooshay105/protein-fold-predictor/issues";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
	return (
		<section className="flex flex-col gap-3 py-6 border-b border-line/25 last:border-b-0">
			<h2 className="text-2xl font-bold">{title}</h2>
			{children}
		</section>
	);
}

export default function Privacy() {
	return (
		<PageShell>
			<div className="flex flex-col gap-3 pb-6 border-b-2 border-line">
				<h1 className="text-4xl sm:text-5xl font-bold">Privacy</h1>
				<p className="text-lg text-secondary-font-color max-w-[40rem]">
					What Protein Fold Predictor collects, why, and how to turn it off. Last updated {UPDATED}.
				</p>
			</div>

			<Section title="Your analytics choice">
				<p>
					You can change this at any time here or in Settings, Preferences. Guests save their choice in a browser cookie. Signed-in users save it on their account, and a decline is also kept in the cookie so it still applies after you sign out.
				</p>
				<ConsentChoice />
			</Section>

			<Section title="Who runs the site">
				<p>
					Malcolm Hauser runs Protein Fold Predictor and is responsible for the data described here. Email{" "}
					<a href={`mailto:${CONTACT_EMAIL}`} className="underline">
						{CONTACT_EMAIL}
					</a>{" "}
					or open an issue on{" "}
					<a href={ISSUES_URL} target="_blank" rel="noreferrer" className="underline">
						GitHub
					</a>
					.
				</p>
			</Section>

			<Section title="Analytics (PostHog)">
				<p>
					We use PostHog, hosted in the United States, only to learn whether people use the site. We do not record your
					screen, clicks, typing, sequences or results.
				</p>
				<ul className="list-disc pl-6 flex flex-col gap-1">
					<li>
						<strong>If you accept:</strong> PostHog stores a random id in a cookie and local storage so repeat visits count
						as one person. If you are signed in, it is linked to your account id (never your name or email). Each page view
						sends the page address, your browser and device type, and the country PostHog works out from your IP address.
					</li>
					<li>
						<strong>Before you choose, or if you decline:</strong> PostHog does not store a tracking ID in your browser. Page views are sent
						without an id, and PostHog works out a daily anonymous count on its servers.
					</li>
				</ul>
				<p>
					The legal basis is your consent for the cookie, and our legitimate interest in knowing the site is used for the
					anonymous count. You can withdraw consent above at any time.
				</p>
			</Section>

			<Section title="fold-server heartbeat">
				<p>
					fold-server, the program you can run on your own computer, sends a short message to this site when it starts and
					once a day: a random install id, its version, its update channel, and whether emergency updates are on. It sends
					no hostname, jobs, sequences, users or tokens. The site passes it to PostHog. Turn it off by starting fold-server
					with <code>--no-telemetry</code> (it is remembered) or by setting <code>FOLD_SERVER_TELEMETRY=0</code>.
				</p>
			</Section>

			<Section title="Accounts (Clerk)">
				<p>
					Signing in is optional. If you make an account, Clerk stores your email, name, sign-in details and your
					settings (font, guidance level, analytics choice, organization fold-servers) and sets the cookies it needs to keep
					you signed in.
				</p>
			</Section>

			<Section title="Predictions">
				<p>
					When you press Predict, your sequences go to NVIDIA&apos;s hosted models and, for alignments, to the ColabFold
					MSA server, or straight from your browser to a fold-server you chose. UniProt and the RCSB Protein Data Bank are
					searched from your browser when you use them. We do not keep your sequences or results; your recent runs are kept
					only in your browser&apos;s local storage.
				</p>
			</Section>

			<Section title="Other cookies and storage">
				<p>
					The site sets a <code>font</code> cookie for your chosen typeface and, for guests or after a decline, an <code>analytics_consent</code> cookie for
					your choice above. Both are needed for the site to work as you asked and are not used for tracking.
				</p>
			</Section>

			<Section title="Hosting">
				<p>The site is hosted by Vercel, which handles every request and keeps short-lived server logs.</p>
			</Section>

			<Section title="Your rights">
				<p>
					You can ask to see, correct or delete the data we hold about you, or object to it, by email or GitHub. You can
					delete your account in Settings, and you can complain to your local data protection authority.
				</p>
			</Section>
		</PageShell>
	);
}
