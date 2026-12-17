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

Let each Pro organization set a monthly spending cap and see an estimate before
submission. Do not bill customers for failures on our servers. Personal and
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

The **Simulate USD 1.50 usage** button exists only in test mode. There is no
automatic metering of hosted jobs, because there are no hosted servers yet.
`recordUsage` in `utils/stripe-billing.ts` is ready for it: send the billed
cents, markup included, with the job permit as the identifier so a retry is
never billed twice. Keep all hosted access disabled until the safeguards below
are complete.

## 3. Assumptions and open decisions

- Define which costs are billable, including startup, storage, screening, retries,
  cancellations, edits and batch items. Verify the markup against measured costs.
- Decide how to round fractional cents, handle taxes, prorate the base fee and
  reconcile the maximum authorized amount with the final charge.
- Define whether the cap includes the monthly fee, the billing period boundary,
  who can raise the cap and how to handle jobs already running.
- Confirm payment grace period, retention, Enterprise contact and contract details,
  and future design entitlements.

## 4. Access and accounting before launch

Resolve hosted server identity and the active organization on the server. Apply
screening and model eligibility independently of payment. Keep rate limits and local
queue caps separate from plan pricing. Keep hosted billing out of self-hosted tickets.

Use the weekly slot ledger in #54 only for negotiated Enterprise limits. The
operator-managed private Clerk fields are `hostedPlan` set to `enterprise` and a
positive integer `hostedWeeklyLimit`. Reject invalid overrides.

Pro needs a separate ledger of authorized and settled USD amounts. Atomically
reserve a maximum before admitting work. Use a unique permit and authenticated
events to settle once, release unused holds and reverse server faults. Never
include sequences, job names or structures in billing records.

## 5. Verification before launch

Test simultaneous reservations at the cap, billing period rollover, expired holds,
duplicate events, refunds, failed payments, outages and organization switches.
Verify self-hosted work stays unmetered and Enterprise limits remain independent.
Check display conversions, currency codes and USD fallback. Reconcile test
invoices against the ledger before charging customers.
