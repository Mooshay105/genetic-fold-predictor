import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection, ReviewLinks } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata = publicPageMetadata("/security");

export default function SecurityPage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Security and reporting">How the website and independently managed fold-servers protect access, where those protections end and how to report a concern.</PageIntro>
			<ProseSection title="Who can see a job">
				<p>The website uses Clerk for sign-in and organisation membership. Shared server credentials are kept in private organisation metadata. Short-lived signed tickets identify an individual and role. Treat an administrator token or connection link as a password.</p>
				<p>A member normally sees their own jobs in the active organisation. Administrators can access all jobs on that server, including other organisations using the same instance. Use separate instances for unrelated groups. Before issuing a new shared ticket, the website checks current membership with Clerk. Both the session and membership must show administrator access for an administrator ticket. After removal, existing tickets can still work for up to five minutes.</p>
			</ProseSection>
			<ProseSection title="Where data goes">
				<p>For standard folding, the browser connects to the selected server. A separate alignment service can receive sequences if server MSA is authorised and selected. Check with the operator before sharing information. A configured endpoint is not proof of a private network. Browser searches and optional telemetry have separate destinations described in the privacy notice.</p>
				<p>The site uses content security policies. Browser origin restrictions on fold-server supplement authentication. They do not prevent a person holding a credential from using it elsewhere. Sign out on shared devices and remove downloads and saved local history.</p>
			</ProseSection>
			<ProseSection title="Storage and deletion">
				<p>The operator must protect the data directory, encryption keys, logs and backups. The application does not provide its own disk encryption. Job files and diagnostic output may contain sensitive content. Automatic deletion of finished jobs is off unless the operator sets a retention period.</p>
				<p>The separate refusal log defaults to 30 days or follows the configured retention period. Disabling future refusal logging does not immediately erase earlier entries. Confirm the schedule with your operator.</p>
			</ProseSection>
			<ProseSection title="Safety controls">
				<p>New work remains paused. Missing or incomplete screening decisions must block submissions. A refusal is not a finding of misconduct. No screen establishes that work is safe or lawful. Independent ethics, safety and licensing checks remain necessary.</p>
			</ProseSection>
			<ProseSection title="Report privately">
				<p>If you see unexpected access or a possible vulnerability, stop. Do not examine other users’ data or post details publicly. Email malcolm@malcolmjh.com and contact the affected operator. Include the time, affected component and a brief description without tokens, inputs or personal records.</p>
				<p>The responsible operator should restrict access, rotate compromised credentials, preserve minimal evidence, assess privacy impacts and coordinate notices. No independent audit or certification is claimed.</p>
			</ProseSection>
			<ReviewLinks />
		</PageShell>
	);
}
