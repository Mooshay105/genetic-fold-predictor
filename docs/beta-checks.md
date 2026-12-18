# Private beta checks

Run these checks with synthetic data. Keep public maintenance on, beta access
restricted, predictions paused and live payments off.

## Access monitor

Run `bun run scripts/check-site.ts` for a one-off check. It makes ten anonymous
HEAD requests without following redirects. Production must serve the expected
503 response with retry and cache headers. Beta must redirect to Vercel sign-in.
The check covers the homepage, workbench, billing, terms and version API.
Only the site label, path and status may appear in failure output.

The [GitHub workflow](../.github/workflows/site-monitor.yml) supports manual
runs. Scheduled probes require the repository variable `CHECK_PRIVATE_BETA=true`.
Check Actions usage allowances first. Confirm [workflow failure notifications](https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs)
reach the responsible owner. A passing anonymous probe says nothing about
the signed-in application. Keep the scheduled check off after the public launch.

If a check fails, verify Vercel deployment protection and the production
maintenance flag first. Confirm the selected domains and deployments. Keep
payments and work disabled. Never paste a sign-in redirect or access token in
a report. Repeat the check after recovery.

## Billing and recovery drill

1. Use a separate sandbox organization. Follow [Stripe setup](stripe-setup.md)
   to check out. Check that a member cannot change the cap.
2. Set USD 1.50. Simulate a failed job first. Available usage must stay at
   USD 1.50 with nothing held or sent. Simulate a success. Available usage
   should reach zero. Refresh and try the same success again that UTC day.
3. Compare the upcoming usage subtotal after Stripe processes the event.
   Investigate discrepancies, including older samples outside the ledger.
   Never send another event to offset an uncertain submission.
4. Return the cap to zero. Schedule cancellation only for the disposable
   subscription. Check the displayed date and verify that failed payment
   or cancellation prevents new reservations. Keep the portal accessible.
5. Check the Help menu, tour, Jobs and history, billing and feedback on a
   phone and desktop. Leave email drafts unsent. Confirm no new job can run.

Run `bun run test utils/usage-recovery.test.ts` to exercise 500 competing
reservations and a local snapshot restore. This checks billing records only.
It never accesses a hosted database or measures network throughput.

For a hosted drill, verify the account's [Turso recovery window](https://docs.turso.tech/features/point-in-time-recovery)
and cost first. Restore an isolated copy of synthetic beta data to a new
database at a known UTC timestamp. Leave the source and deployment settings
unchanged. Check database integrity, caps, reported totals and pending amounts
against the snapshot. Verify duplicate rejection. Reconcile events after the
snapshot separately against Stripe before considering any cutover. A restored
copy can lack events Stripe already received. Record elapsed recovery time,
the last recovered event time and any discrepancy. Keep unresolved usage
blocked. No production cutover is part of this drill.

## Scope of the privacy and access review

- Billing rechecks Clerk membership, admin role, organization, customer,
  currency, test or live mode and subscription. The ledger stores hashed
  identifiers and amounts. Treat hashes as sensitive. Retention is undecided.
- Browser analytics allow known page paths and SDK identifiers. Billing,
  unknown paths, URL parameters, fragments, referrers and nested profile
  properties are excluded from the event filter. Existing consent and
  signed-in identification rules still apply. Verify actual outbound events
  with a test account before public launch.
- Support links open a prefilled draft with fixed text. The visitor chooses
  what to include and whether to send. Page errors omit provider diagnostics.
- Preview indexing is disabled. Access still depends on Vercel protection.
  Signed-in mobile testing, alert delivery, live provider recovery, production
  payment processing and independent security review remain UNVERIFIED.
