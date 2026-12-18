import { PageShell } from "@/app/components/page-shell";
import { DraftNotice, PageIntro, ProseSection, ReviewLinks } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata = publicPageMetadata("/terms");

export default function TermsPage() {
	return (
		<PageShell>
			<DraftNotice />
			<PageIntro title="Website terms of use">Proposed agreement between Malcolm Hauser, the website maintainer in New Zealand, and each person using Protein Fold Predictor.</PageIntro>
			<ProseSection title="Scope and acceptance">
				<p>These terms would apply to use of the website once published and accepted. A draft or a course invitation alone does not create an agreement. Use an individual account. Only an authorised representative may agree on behalf of an organisation.</p>
				<p>Use the website only if you have permission to participate. If you need approval from a parent, guardian or course supervisor, obtain it first. Ask your supervisor for an alternative if you cannot participate.</p>
			</ProseSection>
			<ProseSection title="Your account and server">
				<p>Protect your sign-in details, sign out on shared machines and report lost access promptly. Follow the acceptable use policy and your organisation’s study, workplace and research rules.</p>
				<p>You or your institution run the fold-server and control its availability, administrators, storage, backups and alignment services. Check the selected organisation before sharing anything. The maintainer operates the website and does not supply prediction hardware.</p>
			</ProseSection>
			<ProseSection title="Materials and results">
				<p>You keep whatever rights you hold in your work. You must have permission to supply all inputs. You permit the maintainer and chosen operator to process the material each receives only to provide, secure and support the requested service. This permission does not allow publication or model training.</p>
				<p>No ownership or exclusivity of a prediction is promised. Respect course rules, third-party licences, attribution and restrictions on reuse. The website terms do not restrict rights granted separately by an open-source licence.</p>
			</ProseSection>
			<ProseSection title="Limits of the service">
				<p>The workbench is for learning and research. Predictions can be incomplete or wrong. Verify results independently and never rely on them for clinical care, diagnosis, treatment or safety-critical decisions.</p>
				<p>New work is paused pending verified screening. Features may change or stop. Keep permitted copies of work you need. No uptime or recovery guarantee is offered.</p>
			</ProseSection>
			<ProseSection title="Safety, suspension and leaving">
				<p>Access may be limited for suspected misuse, security incidents, legal obligations or loss of membership. Where safe and lawful, the maintainer will explain the decision and consider a private request for review. Refer organisation access decisions to your administrator.</p>
				<p>You may stop using the site at any time. For help closing your account, email malcolm@malcolmjh.com from your account address. Do not include a password or connection link. Account closure does not erase separate organisation records, local browser history or downloads. Contact each operator about its copies.</p>
			</ProseSection>
			<ProseSection title="Changes, disputes and legal rights">
				<p>Material changes will be announced before they take effect where practicable. Fresh acceptance will be sought where required. Urgent safety restrictions may apply immediately.</p>
				<p>Contact the maintainer first to seek a resolution. New Zealand law is proposed to govern these terms, subject to mandatory protections in other applicable jurisdictions. Nothing here excludes rights, remedies or liability that cannot lawfully be excluded. You remain free to contact a regulator or court.</p>
			</ProseSection>
			<ReviewLinks />
		</PageShell>
	);
}
