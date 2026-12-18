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

## Australia East planning estimate

Use Azure Australia East as the first candidate for regional pricing. This
choice keeps the initial cost model close to New Zealand and uses a public,
reproducible rate. It does not establish where all customer data is stored.
The [Azure retail price query](https://prices.azure.com/api/retail/prices?%24filter=armRegionName+eq+%27australiaeast%27+and+armSkuName+eq+%27Standard_NC4as_T4_v3%27+and+priceType+eq+%27Consumption%27)
returned USD 0.684 per hour for the regular Linux NC4as T4 v3 instance.
Recheck the [retail price API](https://learn.microsoft.com/en-us/rest/api/cost-management/retail-prices/azure-retail-prices)
before making any commitment. Exclude Windows, Spot and Low Priority rows.

The following offline scenario allows USD 15 in total monthly costs. The last
argument is optional. The command exits unsuccessfully if costs exceed it.

```sh
bun run scripts/cloud-budget.ts 1 20 30 0.684 60 5.00 15
```

At an assumed 30 minutes each, 20 completed jobs generate USD 10.20 in usage.
With one subscription, income is USD 20.20. Eleven paid hours cost USD 7.53
rounded up. Allowing USD 5 in other expenses leaves USD 7.67 before tax.
Continuous allocation for 730 hours alone would cost USD 499.32.
[Azure billing states](https://learn.microsoft.com/en-us/azure/virtual-machines/states-billing)
matter when estimating idle time. Actual job time, capacity, regional quota,
all-in expense and profitability are UNVERIFIED.

## Operator alerts

The [budget template](../infra/azure-budget.json) defines one monthly budget
for an existing isolated resource group. It requires the approved amount in
the Azure account's billing currency, the owner's email and a UTC month start
such as `2027-01-01T00:00:00Z`. It has no default spending authority and
creates no compute. No deployment is wired into the project.

[Azure budget alerts](https://learn.microsoft.com/en-us/azure/cost-management-billing/costs/tutorial-acm-create-budgets)
at 75% and 100% notify the owner. Charges can continue after either alert.
The template is UNVERIFIED against a live account. Keep allocation disabled
until operator approval, a separate enforced spending limit, idle shutdown and
recovery have all been tested.
