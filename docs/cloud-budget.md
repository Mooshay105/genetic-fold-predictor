# Cloud budget for the private beta

Keep Vercel, Clerk, Stripe test mode and the existing Turso connection.
The private beta requires no rental of compute hardware. Keep production
in maintenance, preview access restricted, and all predictions disabled.

## Compare costs without provisioning

Run the offline calculator with organization count, total successful jobs,
minutes per job, hourly cost in USD, unpaid minutes and other monthly USD costs.

```sh
bun run scripts/cloud-budget.ts 1 20 30 2.00 60 5.00
```

These are hypothetical inputs. One organization pays USD 10 plus 20 charges
of USD 1.50. Ten billable hours and one unpaid hour cost USD 22. Another USD 5
of expenses leaves USD 13 before tax. This example assumes every job fits the
organization's cap. The script never contacts a service.

Use the full instance rate. Include paid idle time, startup and failed work in
unpaid minutes. Include storage, transfer, payment processing, database, support
and monitoring costs in monthly expenses. Model quiet and busy months separately.
Compare an on-demand service with no idle allocation against a fixed rental
using the same workload. A 50% markup alone does not guarantee positive margin.

## Before incurring costs

1. Confirm the provider, region, availability, current rates, data handling and
   an owner-approved maximum monthly infrastructure spend. These remain unverified.
2. Keep the cloud account separate from the employer. Isolate beta from production,
   use restricted credentials and configure spending alerts plus a hard stop for
   new work. A customer cap alone cannot protect the operator from idle costs.
3. Validate cost reporting and outage recovery with synthetic events. Collect
   timings, charges and opaque identifiers only. Do not log customer inputs.
4. Reconcile test invoices and held amounts before allowing paid usage. Keep
   service admission disabled independently of login, billing and maintenance.
