# Launch and rollback

Production stays under maintenance and the beta stays private during preparation.
Keep predictions paused. Record the commit, deployment, reviewer, date and
evidence for each check privately. Keep credentials and real job data out of reports.

## Rehearse the candidate

1. From a clean checkout with the locked dependencies, run the checks below.
   The page check reads the production build. The site check probes the live
   domains and expects maintenance and sign-in protection.
2. Use the [private beta checklist](beta-checks.md) with synthetic accounts and
   separate browser profiles. Test an administrator and a member in two
   organisations. Demote and remove a member while signed in, then request a
   fresh ticket after each change. Verify loss of administrator access and then
   loss of membership. Recheck after the five-minute ticket lifetime. Test
   account closure separately.
3. Test keyboard navigation, 200% zoom, reduced motion, a narrow phone and a
   desktop. Block the example download and retry it. Check consent and withdrawal
   in network traffic, including an account switch. Verify the private mailbox
   and failure notification destination with the responsible owner.
4. Verify the deployment domains, canonical URL, Clerk instance, server-only
   credentials, database permissions, analytics project and maintenance flag
   in each environment. Keep design disabled and the public screening flag off.
   Record settings by name and verification result only.
5. Complete the [privacy and rights review](legal-review.md), [data record](data-handling.md)
   and fictional incident exercise. Obtain independent review. Resolve remaining
   draft fields, approval dates and notices before publishing terms.
6. Require [provider acceptance](biosecurity-screening.md#release-acceptance),
   [installer evidence](screener-installer.md) and signed-off operator tests.
   An upstream merge alone cannot clear the release.

```sh
bun run typecheck
bun run lint
bun run test
bun run build
bun run scripts/check-pages.mjs
bun run scripts/check-site.ts
```

## Promotion record

- A merge into main can publish a beta binary. Merging main into prod can publish
  the stable release. Review the diff, licences, checksums, source tag and update
  notice before merging. Save the previous approved deployment ID, compatible
  binary, checksum list and private backup location.
- For each advertised platform verify the packaged version and updater in an
  isolated environment. Exercise a failed download, restart and recovery.
  A successful native version probe covers only that machine.
- Before public opening, replace the maintenance monitor with a public check.
  Expect home and support to load, anonymous version requests to return 401
  and the beta to stay protected. Verify sign-in separately. Watch errors,
  permission denials and support requests. Record who can roll back.

## Stop and restore

If access crosses accounts, monitoring shows unexpected access, screening fails
open or sensitive data appears in logs, stop promotion immediately.

1. Enable the production maintenance flag and confirm the maintenance probe.
   Restore beta deployment protection separately if needed. Use the site work
   kill switch and redeploy if authorisations must stop. Existing tickets and
   independent servers need separate handling.
2. Notify affected operators privately. Have them stop new work with the server
   kill switch and restart under their incident procedure. Preserve necessary
   records. Follow the [breach plan](privacy-breach-plan.md) if data is involved.
3. Restore the previous approved deployment with maintenance still on. Check
   environment compatibility and database changes first. Rehearse any data
   recovery on an isolated copy before considering changes to live records.
4. For a defective binary, operators should keep work stopped and verify a
   compatible, approved replacement against its published checksum and version.
   Changing channels alone cannot restore a specific version. Publish a
   reviewed correction and retain the incident timeline.
5. Repeat the private checks, document the cause and obtain release approval
   before reopening. Verify public access again after the change.

## Draft beta notes

Shared servers now check current membership before granting access. The
homepage has keyboard navigation and a rotation control. Settings explain what
to do if a change cannot be confirmed. New predictions remain paused. This
update does not install a screening provider.

## Draft announcement for a private preview

Protein Fold Predictor is in private preview. Invited testers can explore the
workbench and review existing results. Predictions remain paused while we
verify screening. Please report problems through Support without including
connection links, research data or account details.
