import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection, ReviewLinks } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata = publicPageMetadata("/acceptable-use");

export default function AcceptableUsePage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Acceptable use">Proposed rules for people using the website and participating organisations’ servers. They apply alongside academic or workplace rules, research approvals and model licences.</PageIntro>
			<ProseSection title="Approved work">
				<p>Use only authorised teaching, research or workplace material within the scope of your course or project. Obtain permission for datasets, alignments, templates and results. Cite sources and disclose software use as your organisation requires.</p>
				<p>Do not submit identifying patient or participant data, confidential material, restricted research or someone else’s unpublished work. Stop and ask your supervisor if you are unsure.</p>
			</ProseSection>
			<ProseSection title="Biological safety">
				<p>Do not use the service to develop, improve or facilitate a biological or chemical weapon, harmful pathogen or toxin, or to plan harm to people, animals or the environment. Do not try to defeat screening or help others evade a refusal.</p>
				<p>Never treat a screening result as ethics approval, a safety assessment or permission to perform laboratory work. Follow your organisation’s safety and research oversight processes.</p>
			</ProseSection>
			<ProseSection title="Protect people and systems">
				<p>Use your own account and only the servers and records you are authorised to access. Do not share tokens, probe another user’s jobs, interfere with logs or controls, overwhelm shared resources or attempt to circumvent limits. Do not use results to identify individuals.</p>
			</ProseSection>
			<ProseSection title="If something goes wrong">
				<p>Stop the affected activity. Report concerns privately to your supervisor or organisation’s security team and, if the website is involved, to malcolm@malcolmjh.com. Keep incident details out of public issues. Give the time, a general description and any non-sensitive incident reference. Keep sensitive evidence in approved systems. For immediate danger use local emergency services.</p>
			</ProseSection>
			<ProseSection title="Review and enforcement">
				<p>The responsible operator may pause submissions, preserve necessary records, restrict access or refer serious incidents to the appropriate authority. Decisions should consider the risk, evidence and impact. Request review through a private contact with your organisation or the maintainer. Review does not override mandatory screening.</p>
			</ProseSection>
			<ReviewLinks />
		</PageShell>
	);
}
