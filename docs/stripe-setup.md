# Stripe setup

The site uses one Stripe integration for both modes. The secret key's prefix
picks the mode:

| Key prefix | Mode | Where it works |
| --- | --- | --- |
| `sk_test_` / `rk_test_` | Test, no real money | Local development and preview (beta) deployments. Refused in production. |
| `sk_live_` / `rk_live_` | Live | Production only, and only with `STRIPE_LIVE_PAYMENTS=1`. |

No webhook, publishable key or browser library is needed. The server asks
Stripe for the subscription every time the billing page loads.

## Environment variables

| Name | Value |
| --- | --- |
| `STRIPE_SECRET_KEY` | Restricted key from step 5 (secret: mark it Sensitive in Vercel). |
| `STRIPE_PRO_PRICE_ID` | The `price_...` ID of the USD 10 monthly fee. |
| `STRIPE_USAGE_PRICE_ID` | The `price_...` ID of the metered usage price. |
| `STRIPE_USAGE_METER` | Optional. The meter's event name, `pfp_prediction_cents` by default. |
| `STRIPE_RETURN_ORIGIN` | Where Stripe sends people back, such as `https://beta.protein-fold-predictor.malcolmjh.com`. Locally `http://localhost:3000`. Defaults to the site URL. |
| `STRIPE_LIVE_PAYMENTS` | `1` to allow live keys. Production only. Leave unset until you are ready to take money. |

## Test mode (do this now)

The Vecklab sandbox already has the two prices and the meter from the earlier
test: `price_1UnccPLjqpwoUGt3m8DRZP2J` (Pro) and `price_1UnchWLjqpwoUGt3M9b543UY`
(usage). You can reuse them and skip to step 4.

1. **Pro price.** In the Stripe Dashboard (test mode or a sandbox), create a
   product called "Protein Fold Predictor Pro" with a recurring price of
   **USD 10.00 per month**, flat rate. Copy its `price_...` ID.
2. **Meter.** Under Billing > Meters, create a meter with the event name
   `pfp_prediction_cents` and aggregation **Sum**. Keep the default payload keys
   (`stripe_customer_id` and `value`).
3. **Usage price.** Create a product called "Hosted predictions" with a
   usage-based recurring price of **USD 0.01 per unit, monthly**, linked to that
   meter. Copy its `price_...` ID. One unit is one billed US cent, markup included.
4. **Customer portal.** Under Settings > Billing > Customer portal, allow
   updating payment methods, viewing invoices and cancelling subscriptions, then
   **save**. Stripe refuses portal sessions until these settings are saved.
5. **Restricted key.** Under Developers > API keys, create a restricted key with:
   - Customers: Write
   - Checkout Sessions: Write
   - Subscriptions: Read
   - Customer portal: Write
   - Billing meter events: Write

   The optional **Check invoice usage** button calls Stripe’s
   [invoice preview](https://docs.stripe.com/api/invoices/create_preview).
   Access with the current restricted key is UNVERIFIED. If denied, check
   the failed request in Stripe Workbench before changing any permission.
   Keep the key restricted.

   If a permission is missing, the billing page says which step Stripe refused
   with a 403.
6. **Local.** Add the variables above to `.env.local` (with
   `STRIPE_RETURN_ORIGIN=http://localhost:3000`) and run `bun run dev`. Or run
   `bun run dev:stripe` with the two price IDs exported; it asks for the key
   with hidden input and keeps it out of files.
7. **Beta.** In Vercel, add the same variables to the **Preview** environment
   only, with `STRIPE_RETURN_ORIGIN=https://beta.protein-fold-predictor.malcolmjh.com`.
   Redeploy `main` so they take effect.
8. **Try it.** Sign in as an organization admin, open Settings > Fold servers >
   **Billing (Stripe test mode)**, and choose **Open test checkout**. Pay with
   card `4242 4242 4242 4242`, any future date and any CVC. Back on the billing
   page, try **Manage billing**. Set the monthly cap to USD 1.50. Choose **Simulate a failed job**
   and check that the full amount is still available. Then choose
   **Simulate USD 1.50 usage** once. Remaining usage should reach zero. Repeat
   the request on the same UTC day to verify it does not add a second charge.
   Choose **Check invoice usage** after a few minutes. It compares usage
   before tax and discounts. Check the monthly fee separately in Stripe.
   Check for asynchronous meter errors. Return the cap to zero when done.

The existing Turso database URL and auth token are required for usage caps.
Use separate Preview credentials with permission to create the tables
`pro_caps` and `pro_usage` on first use. No database values go to the client.
The portal and subscription status still work when usage storage is unavailable.

## Live mode (after the company, bank account and lawyer)

1. Activate the Stripe account in the company's name and add its bank account.
2. In live mode, repeat steps 1 to 5. Live mode has its own products, prices,
   meter, portal settings and keys; test IDs do not work there.
3. In Vercel, add the live variables to the **Production** environment only,
   plus `STRIPE_LIVE_PAYMENTS=1`. Keep the test variables in Preview.
4. The public site stays behind the maintenance page until you turn the
   `maintenance-mode` flag off.

Live and test customers are kept apart: an organization that subscribed in test
mode starts with no live subscription.
