import type { Metadata } from "next";
import Link from "next/link";
import { PageShell } from "@/app/components/page-shell";
import { PageIntro, ProseSection } from "@/app/components/prose";
import { publicPageMetadata } from "@/utils/site-url";

export const metadata: Metadata = publicPageMetadata("/security");

export default function SecurityPage() {
	return (
		<PageShell>
			<PageIntro title="Security">How the site and fold-server handle sequences, results and access. This describes what the software does today.</PageIntro>

			<ProseSection title="Where your sequences go">
				<p>
					Your browser sends each job straight to a fold-server that you or your organization run. The site does not receive,
					store or forward sequences or structures, and it uses no hosted model APIs. fold-server runs the models on its own
					machine, and sequences leave it only when its administrator turns on an MSA server.
				</p>
			</ProseSection>

			<ProseSection title="Access to a fold-server">
				<ul className="list-disc pl-5 flex flex-col gap-1.5">
					<li>Each fold-server has its own admin token. Treat its connection link like a password.</li>
					<li>
						An organization&apos;s fold-server tokens stay on the site&apos;s server. Members get signed tickets that expire after five
						minutes instead of the token.
					</li>
					<li>A personal connection link is kept in the page&apos;s memory only, and is gone after a reload or sign-out.</li>
					<li>fold-server records an owner for each job. Members see their own jobs; organization admins can manage all of them.</li>
					<li>fold-server only accepts browser requests from this site&apos;s origins, plus any its operator adds.</li>
				</ul>
			</ProseSection>

			<ProseSection title="Data on the fold-server">
				<ul className="list-disc pl-5 flex flex-col gap-1.5">
					<li>Finished jobs and their results are deleted after 30 days by default. The operator can change this.</li>
					<li>The server log records job IDs and statuses, not sequences, structures or job names.</li>
					<li>
						fold-server keeps its files in a directory only its user can read, but does not encrypt them. Run it on an encrypted disk.
					</li>
				</ul>
				<p>
					The{" "}
					<Link href="/docs#data" className="underline">
						docs
					</Link>{" "}
					explain retention and disk encryption in more detail.
				</p>
			</ProseSection>

			<ProseSection title="The site">
				<ul className="list-disc pl-5 flex flex-col gap-1.5">
					<li>Sign-in is handled by Clerk.</li>
					<li>Pages are served with a Content-Security-Policy. The signed-in workbench runs only scripts carrying a per-request nonce.</li>
					<li>Analytics are optional and described on the privacy page.</li>
				</ul>
			</ProseSection>

			<ProseSection title="Certifications and reporting">
				<p>
					Protein Fold Predictor holds no security certifications and has not had an independent audit. A dedicated address for
					reporting vulnerabilities has not been published yet; until then, use the contact details on the{" "}
					<Link href="/privacy" className="underline">
						privacy page
					</Link>
					.
				</p>
			</ProseSection>
		</PageShell>
	);
}
