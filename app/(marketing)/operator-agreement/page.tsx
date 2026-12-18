import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection, ReviewLinks } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata = publicPageMetadata("/operator-agreement");

export default function OperatorAgreementPage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Shared server agreement">Proposed terms between Malcolm Hauser, the website maintainer, and an organisation operating its own fold-server. This template can be used by a university, company or research group.</PageIntro>
			<ProseSection title="Parties and scope">
				<p>Operator legal name and address [complete]. Authorised representative [complete]. Technical, privacy and safety contacts [complete]. Approved server, organisation ID, users, locations and purposes [complete]. Start and review dates [complete]. No organisation is committed by this draft.</p>
				<p>The maintainer provides access to the website and connection features. The operator provides its own infrastructure, administration and user support. Neither party can bind the other. No service level or continuous availability is promised.</p>
			</ProseSection>
			<ProseSection title="Access and supervision">
				<p>The operator verifies membership, assigns administrators sparingly, reviews privileges and removes access when people leave. Before sending an invitation, the operator tells the invitee what it will share with the website, why, and how to contact both parties. The operator records when it sent the notice and provides the rules before access. The maintainer checks what notice the invitee received and provides any missing information. Course teams provide appropriate supervision and an alternative if required.</p>
				<p>Use a dedicated deployment for each trust boundary. Server administrators may see all jobs on that server. Do not use the same deployment for unrelated organisations relying on administrator isolation. The operator must approve storage of the shared server credential in Clerk private organisation metadata and rotate it after suspected exposure.</p>
			</ProseSection>
			<ProseSection title="Information handling schedule">
				<p>Before connection, record approved data categories, purposes, recipients, service providers, processing countries, access roles, retention periods, backup expiry and deletion method [complete]. Confirm which party handles each privacy obligation and whether an additional processing or transfer agreement is needed. Pause onboarding until this is settled.</p>
				<p>The maintainer handles website identity, settings, access tickets, diagnostics and support. The operator controls submitted material, results, local logs, backups and any alignment service. Each party limits access to authorised people and uses information only for agreed purposes or as required by law. Neither may repurpose the other’s material for training or publication without separate authority.</p>
			</ProseSection>
			<ProseSection title="Server and data safeguards">
				<p>The operator secures transport and storage, protects credentials, patches systems, checks licence eligibility, tests recovery and sets deletion schedules. Both parties protect non-public information and notify one another of material changes to relevant providers or controls.</p>
				<p>The operator must document any alignment destination, its retention and location, and obtain applicable permissions. Honour each user’s refusal of external alignment. Keep new submissions unavailable until screening is verified. Report suspected misuse using approved institutional channels.</p>
			</ProseSection>
			<ProseSection title="Incidents and individual rights">
				<p>Notify the other party promptly through the agreed private channel about incidents affecting shared users. Contain the issue, preserve necessary evidence, assess impact and coordinate notices. Each party remains responsible for its own legal deadlines. Forward access and correction requests securely to the responsible party and assist where lawful.</p>
			</ProseSection>
			<ProseSection title="Exit and disputes">
				<p>Either party may end participation by written notice or suspend access immediately for a safety or security risk. Stop issuing credentials, disconnect the server, rotate secrets and arrange permitted exports. Return or securely delete information according to the agreed schedule and document any legal holds. Confidentiality obligations continue for retained material.</p>
				<p>Escalate unresolved issues to the named representatives. Proposed governing law is New Zealand law, subject to mandatory rights. Agree liability allocation, insurance, notice periods and any required institutional amendments with counsel before signing.</p>
			</ProseSection>
			<ProseSection title="Approval record">
				<p>Attach the agreed information schedule and any institutional amendments. Record the version of the website terms, privacy notice and acceptable use policy supplied to users. Software licences remain separate.</p>
				<p>For the operator [name, authority, signature, date]. For the maintainer [name, signature, date]. This draft is for review only.</p>
			</ProseSection>
			<ReviewLinks />
		</PageShell>
	);
}
