# Private beta checks

Run these checks with synthetic data. Keep public maintenance on, beta access
restricted, and predictions paused.

## Access monitor

Run `bun run scripts/check-site.ts` for a one-off check. It makes anonymous
HEAD requests without following redirects. Production must serve the expected
503 response with retry and cache headers. Beta must redirect to Vercel sign-in.
The check covers every registered public page, the workbench and the version API.
Only the site label, path and status may appear in failure output.

The [GitHub workflow](../.github/workflows/site-monitor.yml) supports manual
runs. Scheduled probes require the repository variable `CHECK_PRIVATE_BETA=true`.
Check Actions usage allowances first. Confirm [workflow failure notifications](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)
reach the responsible owner. A passing anonymous probe says nothing about
the signed-in application. At launch, set the repository variable `SITE_MONITOR_MODE=public`
to expect HTTP 200 for pages (including the workbench sign-in screen) and
401 for the anonymous version request. Beta still requires protection. The
mode affects only expectations. Clear it on rollback. Leave scheduling off
unless the notification owner and Actions budget are confirmed.

If a check fails, verify Vercel deployment protection and the production
maintenance flag first. Confirm the selected domains and deployments. Keep
work disabled. Never paste a sign-in redirect or access token in
a report. Repeat the check after recovery.

## Self-hosted access checks

1. Check the signed-out experience, sign-in dialog, tour, support links and Jobs
   and history on desktop and mobile. Leave feedback drafts unsent.
2. Use a test organization. Confirm that a member can see the shared server
   without receiving its admin token. Switch organizations and verify isolation.
3. Verify that submissions, retries and edits stay blocked while screening is
   unavailable. Use synthetic records only.
4. Run `bun run test utils/quota.test.ts utils/org-server-actions.test.ts`.
   The tests use temporary in-memory data. Verify that an outage blocks
   heartbeats but leaves account settings and server tickets available.
5. Check consent choices and browser analytics with a test account. Confirm
   that query strings, fragments and private links stay out of events.

## Privacy and recovery

Authenticated heartbeats use hashed user and organization identifiers for
rate limits. Protect those counters and the private organization metadata.
Keep credentials out of backups shared for testing. A site database restore
cannot recover files on an independently managed fold-server. Server owners
manage their own access, backups and deletion schedules.

Confirm the access monitor reaches its owner. Review incident handling and
data retention in the [document checklist](legal-review.md) before launch.
