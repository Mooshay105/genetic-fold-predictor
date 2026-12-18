# Hosted plans

Stripe checkout, the customer portal and a test usage sample work in test mode.
Live payments stay off until `STRIPE_LIVE_PAYMENTS=1` is set. There is no hosted compute yet. The site connects to
customer-run fold-servers.

## 1. Product decisions

| Plan | Monthly fee | Hosted predictions | Support |
| --- | --- | --- | --- |
| Pro | USD 10 per organization | Prediction cost plus a 50% markup, no weekly limit | Email |
| Enterprise | Negotiated through Contact us | Limits agreed per organization | By agreement |

Pro replaces the proposed weekly allowance. At USD 20 of eligible usage cost, the
usage charge is USD 30 and the monthly total is USD 40 before any applicable taxes.
A 50% markup means multiplying cost by 1.5. The monthly fee is separate.

Pro admins set a monthly usage cap. The billing page shows an illustrative quote. Do not bill customers for failures on our servers. Personal and
organization-run servers incur no platform or prediction charges.

## 2. Currency and billing

Use USD for prices, caps, accounting and invoices. Label every amount with its ISO
currency code. Show the local estimate prominently beside the actual USD price,
including on future quotes and cap settings. Always identify USD as the charge
currency. The display currency never determines entitlement or changes a charge.

The pricing draft uses [ECB reference rates](https://www.ecb.europa.eu/stats/policy_and_exchange_rates/euro_reference_exchange_rates/html/index.en.html)
for information only. Convert USD through the euro using one dated snapshot.
Allow visitors to change the display currency. When the rate or region is unknown,
show the explicit USD amount. Never send visitor or job data to the ECB.

Clerk handles identity and organization membership. [Stripe Billing](https://docs.stripe.com/billing/subscriptions/quantities)
handles the fixed fee and metered usage. A subscription never grants access to
hosted compute yet. The server reads the subscription straight from Stripe on
each billing check, for the active organization only. A Clerk plan claim cannot
grant Pro. The optional settings preview (`HOSTED_PLAN_PREVIEW=1`) grants no access.
Users without a plan should see “Choose a plan” for hosted jobs and retain access
to their own servers and results.

### Stripe setup

[Stripe setup](stripe-setup.md) lists the Dashboard steps and environment
variables. The same code runs in test and live mode; the key's prefix picks the
mode. Test keys work locally and on preview deployments and are refused in
production. Live keys work only in production with `STRIPE_LIVE_PAYMENTS=1`.
Each mode keeps its own customer link in the organization's private metadata
(`pfpStripeSandboxCustomerId` for test, `pfpStripeCustomerId` for live).

Only organization admins can act. Enterprise contracts bypass self-serve billing.
A failed or ambiguous subscription lookup blocks checkout and usage reporting.
Admins manage cards, invoices and cancellation in Stripe's customer portal.
Failed payments show as inactive (`past_due` or `unpaid`); Stripe's own retry
and email settings handle dunning. No webhook is needed because every check asks
Stripe directly.

## 3. Monthly usage cap

- Organization admins enter a recurring USD amount. The cap defaults to zero.
  It covers usage including the markup. The USD 10 base fee and tax are separate.
  Lowering it never cancels existing holds or reverses charges.
- Use the verified [metered item's period](https://docs.stripe.com/api/subscriptions/object).
  A missing or stale period blocks spending. Never substitute the local calendar month.
  Read-only portal access remains independent of usage storage.
- The server stores hashed account and event keys, cents, timestamps and status in
  Turso. Test and live keys have separate scopes. A single conditional insert checks
  all current holds and charges against the cap. If storage fails, block new usage.
- Only the daily test sample exercises the complete billing path. A USD 1.00 synthetic
  cost becomes USD 1.50. The estimate uses whole minutes and an illustrative hourly
  rate, rounded to the nearest cent after markup. These are not provider quotes.
- A successful settlement can reduce a hold. Settle at zero for a confirmed server
  failure before reporting. The ledger freezes the amount and timestamp before
  reporting. Ambiguous responses leave funds held. Retrying the same sample that
  UTC day uses the original event and timestamp. Stop automatic retries after 23
  hours or period end. [Stripe enforces uniqueness for at least 24 hours](https://docs.stripe.com/api/billing/meter-event/create).
- [Stripe processes events asynchronously](https://docs.stripe.com/billing/subscriptions/usage-based/recording-usage-api).
  Reported usage is an acknowledgement, not a finalized invoice. Review unresolved
  events and invoices in Stripe. Never resend under a new ID to fix a timeout.
  Historical samples sent before this ledger and Dashboard entries are excluded.

### Invoice checks and failure handling

A failed test job releases the full reservation before contacting the meter.
A failure discovered after submission requires review. Never mark a refund
complete based only on a local update. A [meter event adjustment](https://docs.stripe.com/api/billing/meter-event-adjustment/create)
can be pending. Finalized invoices require separate handling.

Admins can compare acknowledged usage with the upcoming invoice. The check
requires one unprorated usage line for the correct period and price. It compares
the [line subtotal](https://docs.stripe.com/api/invoice-line-item/object)
before tax and discounts. Differences, pending holds and partial previews
require investigation. Scheduled cancellation displays the UTC date.
An overdue, unpaid or expired subscription blocks new usage.

See the [private beta checklist](beta-checks.md) for recovery and testing.

## 4. Access and accounting before launch

Resolve hosted server identity and the active organization on the server. Apply
screening and model eligibility independently of payment. Keep rate limits and local
queue caps separate from plan pricing. Keep hosted billing out of self-hosted tickets.

Use the weekly slot ledger in #54 only for negotiated Enterprise limits. The
operator-managed private Clerk fields are `hostedPlan` set to `enterprise` and a
positive integer `hostedWeeklyLimit`. Reject invalid overrides.

Before real hosted work, connect the spending ledger to a trusted provider
quote and authenticated completion events. Define billing for startup, storage,
retries, cancellations and batch jobs. Add recovery for orphaned holds, asynchronous
meter errors, refunds and finalized invoice reconciliation. Decide retention, grace periods,
tax and proration. Do not enable live payments or hosted access during beta.
See [cloud planning](cloud-budget.md).

## 5. Verification before launch

Test simultaneous reservations at the cap, billing period rollover, expired holds,
duplicate events, refunds, failed payments, outages and organization switches.
Verify self-hosted work stays unmetered and Enterprise limits remain independent.
Check display conversions, currency codes and USD fallback. Reconcile test
invoices against the ledger before charging customers.
