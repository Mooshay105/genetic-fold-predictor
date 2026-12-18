import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection, ReviewLinks } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";
import { ConsentChoice } from "@/app/components/analytics";

export const metadata = publicPageMetadata("/privacy");

export default function PrivacyPage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Privacy notice">Malcolm Hauser operates Protein Fold Predictor in New Zealand. Contact malcolm@malcolmjh.com. Address for notices [confirm before publication]. Your chosen server operator also handles information separately.</PageIntro>
			<ProseSection title="Your choices">
				<p>Public information pages do not require a website account. Restricted previews can require separate host authentication. Sign in to use the workbench. Declining analytics cookies does not affect access. You can choose not to connect a server or use external searches.</p>
				<ConsentChoice />
			</ProseSection>
			<ProseSection title="Accounts, invitations and settings">
				<p>Clerk handles sign-in, session cookies, email addresses, display names, account identifiers, preferences, organisation memberships and roles. We use these to authenticate you, show settings and authorise access. Your organisation may supply invitation and membership details and manage eligibility. Ask your administrator about its source and rules.</p>
				<p>For a shared server, Clerk private organisation metadata holds its name, address, administrator credential and who added it. Your browser presents a temporary signed ticket to the operator, which receives your account ID, display name, organisation and role. Members can see connection details excluding the administrator credential.</p>
			</ProseSection>
			<ProseSection title="Jobs and alignment">
				<p>New submissions are paused. In the standard folding workflow your browser sends inputs and retrieves results directly from the selected server. The website issues permissions and can receive the server ID, model and server instance ID. Administrators may inspect jobs, results and logs. Keep personal connection links private.</p>
				<p>External multiple sequence alignment (MSA) can disclose sequences to a separate service chosen by your server operator. Leave it off to decline that lookup. Supplied files still go to your chosen server. Ask the operator about locations, permissions and retention first. Browser searches send queries to UniProt or RCSB PDB when you use those features.</p>
			</ProseSection>
			<ProseSection title="Screening and retention">
				<p>Mandatory screening currently lacks a verified provider. A server may record a refusal or outage with a time, user identifier, scope, provider, outcome and job ID where available. The refusal log excludes job names and sequences. Administrators can disable future logging. Its default retention is 30 days unless the server has a configured retention period.</p>
				<p>Automatic deletion of finished jobs and results is off by default. Ask the operator for its schedule, including logs and backups. Leaving an organisation or deleting an account does not automatically remove these records. Browser history, downloads and exported bundles can remain on your device.</p>
			</ProseSection>
			<ProseSection title="Website operation and analytics">
				<p>Vercel processes network requests and may keep IP addresses, request metadata and logs for delivery and security. The site uses a font cookie and remembers analytics choices in a browser cookie or account settings. Clerk uses its own authentication storage.</p>
				<p>When configured, PostHog in the United States receives limited page-view information. Before a choice or after declining, the site requests cookieless counting. Accepting allows identifiers in browser storage and links visits to the signed-in account ID. The website filters page paths and excludes query strings and fragments from analytics events. Network requests may expose IP addresses. Change your choice above or in Preferences.</p>
			</ProseSection>
			<ProseSection title="Server diagnostics and support">
				<p>With a configured key, the optional server heartbeat sends an installation ID, version, channel and update preference at startup and daily. The site can forward these fields to PostHog. Turso holds hashed user and organisation identifiers, time windows and counts for rate limiting. Counters are overwritten on later use. Operators can turn off the heartbeat.</p>
				<p>Support email includes your address and anything you send. Use a private channel and minimise sensitive details. Public issue reports may be visible to anyone. We use messages to respond and resolve problems.</p>
			</ProseSection>
			<ProseSection title="Overseas handling and retention">
				<p>Providers and server operators may process information overseas. Review the specific operator’s notice before use. We will assess provider arrangements and applicable safeguards before sharing information overseas. Confirm provider locations, safeguards and retention periods for accounts, logs, analytics, counters, support and backups before publication [review required].</p>
				<p>We aim to keep personal information only for as long as needed for the stated purposes and applicable obligations, then delete or de-identify it. Clearing browser data does not delete remote records.</p>
			</ProseSection>
			<ProseSection title="Access, correction and concerns">
				<p>Email the maintainer for access, correction, deletion enquiries or a privacy complaint. We may need to verify your identity. If a correction is declined, you may request that a statement of correction be attached. Contact the operator separately for server records. Deletion may be limited by retention obligations.</p>
				<p>If your concern remains unresolved, you can contact the <a className="underline" href="https://www.privacy.org.nz/">New Zealand Privacy Commissioner</a>. Other local rights may also apply.</p>
			</ProseSection>
			<ReviewLinks />
		</PageShell>
	);
}
