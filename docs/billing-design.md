# Hosted plans

Draft only. The site currently uses customer-run servers. This proposal collects no
payments and grants no hosted access.

## 1. Product decisions

| Plan | Monthly price | Hosted allowance | Support |
| --- | --- | --- | --- |
| Pro | $20 | 20 predictions per rolling seven days | Email |
| Enterprise | Negotiated through Contact us | Admin-configured per organization | By agreement |

There is no free hosted tier. A signed-in user without a plan sees “Choose a plan”
before submitting hosted work. Keep existing results readable. No subscription
changes model eligibility or screening requirements.

## 2. Access and accounting

Resolve hosted server identity and the active organization on the server. Read
Enterprise limits only from administrator-controlled Clerk organization metadata.
Keep plan allowances separate from API rate limits and local queue caps.
Clerk Billing is the intended provider. Its exact entitlement API is UNVERIFIED.

Reserve usage atomically before issuing a one-use permit. Use a unique reservation
ID and trusted job events to reconcile submissions, expired permits and server
faults. Duplicate events must have no additional effect. Keep sequences, job names
and structures out of accounting records.

## 3. Assumptions for owner review

- The Pro price and allowance apply per organization. Currency remains open (USD or NZD).
- A submitted fold job counts as one prediction. Batch items count individually.
  Decide how edits, cancellations and user-requested retries count.
- Use a continuously rolling seven-day window. Server faults restore the allowance.
- Only operator-hosted jobs consume a plan allowance. Personal and organization-run
  servers remain unmetered.
- Confirm the payment grace period, ledger retention, Enterprise contact destination
  and future design entitlements before launch.

## 4. Tests required before launch

Cover no-plan guidance, the twentieth and twenty-first jobs, simultaneous requests
for the final slot, the exact seven-day boundary, server fault reconciliation,
duplicate events, organization switching, missing Enterprise limits, and customer-run
servers. Verify a storage outage cannot issue a hosted permit.
