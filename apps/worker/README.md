# Pressline Worker

Run `npm install` and `npm run build` at the repository root, then work in this directory. Put `HASH_SECRET=anything` and `ADMIN_TOKEN=anything` in `.dev.vars`.

```sh
npx wrangler d1 migrations apply pressline-db --local
npm run dev
```

## Who can send email

People sign in with an emailed link when they add the connector. API keys from before that still work, and `POST /api/keys` still makes them. An account that signs in is a preview until it has an active production subscription.

| Key      | How it is made                                                                          | Can send to                                                               |
| -------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Preview  | Every public key while billing is closed, and any key without a production subscription | Three test books in total. Otherwise it builds previews                   |
| Paid     | A live key created while billing is open, with an active production subscription        | One `@kindle.com` or `@free.kindle.com` address, after a code confirms it |
| Operator | `npm run admin -- operator-key ADDRESS`                                                 | Addresses in `TEST_RECIPIENT_ALLOWLIST`                                   |

Each key and each subscription stores the Stripe environment it was created in. Sending needs both to be `production`, so a sandbox key or a test card payment can never send, even after you open real billing. `users.plan` is an old column that nothing reads.

Limits, which live in `src/limits.ts`:

| Limit                                 | Preview | Paid        | Operator    |
| ------------------------------------- | ------- | ----------- | ----------- |
| Editions built per day                | 30      | 200         | 100         |
| Emails per hour, per day, per 30 days | 0       | 10, 40, 500 | 20, 20, 200 |
| Request size                          | 7 MB    | 25 MB       | 25 MB       |

- One network can create 10 keys and build 60 previews a day.
- One Kindle address gets at most 40 editions and 3 verification codes a day, counted across all accounts.
- The whole service stops at `DAILY_SEND_LIMIT` emails a day. Raise it as you grow.
- Bursts are limited to 60 requests a minute for each key, and 20 a minute for each network on each public form.

## Configuration

Set secrets with `npx wrangler secret put NAME`. Everything else is under `[vars]` in `wrangler.toml`.

| Name                                          | Kind   | Use                                                                |
| --------------------------------------------- | ------ | ------------------------------------------------------------------ |
| `HASH_SECRET`                                 | Secret | Required. Keys the hashes in limit counters and verification codes |
| `ADMIN_TOKEN`                                 | Secret | Protects `/api/admin`. Without it those routes return 404          |
| `STRIPE_ENV`                                  | Var    | `test` (default) or `production`                                   |
| `STRIPE_PRICE_MONTHLY`, `STRIPE_PRICE_YEARLY` | Vars   | Recurring Stripe Price IDs for $5/month and $50/year               |
| `STRIPE_SECRET_KEY`                           | Secret | Stripe API key for the selected mode                               |
| `STRIPE_WEBHOOK_SECRET`                       | Secret | Signing secret of the Stripe webhook endpoint                      |
| `X_PIXEL_ID`                                  | Var    | Turns on the X Pixel and its consent notice                        |
| `X_LEAD_EVENT_ID`, `X_PURCHASE_EVENT_ID`      | Var    | Event IDs from X Events Manager, such as `tw-abc12-def34`          |
| `FROM_EMAIL`, `FROM_NAME`                     | Var    | The sender. Onboard the domain to Cloudflare Email Sending first   |

Without the `EMAIL` binding, the Worker falls back to AgentMail (`AGENTMAIL_API_KEY`, `AGENTMAIL_INBOX_ID`) or Resend (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`).

## Stripe Checkout

The checked-in prices belong to the PhoneScreen AI LLC test product. In `test`, operator keys can start test Checkout sessions. Public keys stay in preview and the site shows the waitlist. D1 stores test mode as `sandbox` for compatibility with existing keys.

1. In the matching Stripe mode, add a webhook for `https://presslinemcp.com/api/webhooks/stripe`. Select snapshot events for `checkout.session.completed`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid` and `invoice.payment_failed`.
2. Configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as Worker secrets. The API key needs access to create Checkout sessions and retrieve subscriptions. Keep local test secrets out of version control.
3. To open public billing, use the production webhook and API key, replace both test prices with live Price IDs and set `STRIPE_ENV` to `production`. Check `/api/health` for `"billing":"live"`. This checks local configuration only. Verify a complete checkout and cancellation against Stripe before launch.

A Checkout session belongs to one Pressline user. Stripe copies the user ID to the subscription metadata. The webhook checks the price and grants access only for active or trialing subscriptions. If the deployment receives invoices for other products, their subscriptions grant no access.

To pause public signups with existing subscribers, switch only `STRIPE_ENV` back to `test`. Keep the live secrets, webhook and live prices in place so renewals and cancellations still reach existing subscriptions. Operator checkout requires test credentials and remains unavailable during this pause.

## Campaign attribution

A visit with `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `ref` or `twclid` in the address is stored in `utm_visits`. The browser keeps the ID of its first tagged visit for 30 days and sends it with a waitlist signup. `POST /api/keys` accepts it too. Accounts made through the email sign-in are not linked to a visit yet, so `report` does not count them. The `conversions` table then records the first time each account signs up, starts checkout, pays and sends to a Kindle.

In the EEA, the UK and Switzerland the browser keeps the ID only after the visitor accepts the ad notice. Without that, a waitlist signup still counts for the campaign when it happens on the same page view.

## X Pixel

Paste the pixel ID into `X_PIXEL_ID` and deploy. Visitors then see a notice, and nothing loads from X until they choose Allow. A Global Privacy Control signal counts as a no.

Create a Lead event and a Purchase event in X Events Manager and paste their IDs as well. Without them, the page falls back to the older `twq('track', ...)` call, which X may not count. The page view needs only the pixel ID. The site no longer reports a Lead, because people now sign up inside their assistant. A purchase is reported only after Stripe's webhook confirms a production payment.

The tag runs in a hidden frame at `/x-pixel`. X's script looks for email fields in its page and sends a hash of what it finds. The frame has no fields, so waitlist addresses stay private. Do not move the tag into the landing page.

## Operator commands

Run these at the repository root. They read `PRESSLINE_ADMIN_TOKEN` from the environment or from `~/.config/pressline/admin.env`.

```sh
npm run admin -- report --days 30
npm run admin -- report --tests
npm run admin -- operator-key you@your-test-inbox
```

`report` shows visits, waitlist signups, keys, checkouts, purchases and first sends for each `utm_campaign`. It leaves out operator keys, sandbox payments and campaigns whose name starts with `test-`. Add `--tests` to include them. `operator-key` saves a sending key to the same file and does not print it.

## API

Send JSON bodies. Use `Authorization: Bearer <api_key>` on checkout and MCP calls.

| Method and path               | Request                                                                                                                                                                                                                      |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /api/health               | Public health probe. `billing` is `test`, `live` or `misconfigured`                                                                                                                                                          |
| POST /api/keys                | `{"kindle_email":"reader@kindle.com"}` returns a new key, the sender address to approve and four client configurations. `mode` can be `live` or `test`, and is always `test` while billing is closed. `visit_id` is optional |
| POST /api/waitlist            | `{"email":"you@example.com"}`, with an optional `visit_id`                                                                                                                                                                   |
| POST /api/track               | Optional `utm_*`, `ref` and `twclid` strings. Returns a `visit_id`                                                                                                                                                           |
| POST /api/checkout            | Returns a checkout URL for the current key. Pass `{"plan":"year"}` for annual billing or omit the body for monthly. MCP `configure` takes the same `plan` with `start_checkout: true`                                        |
| GET /api/checkout/status      | `?checkout_id=ID` says whether the webhook has confirmed that checkout                                                                                                                                                       |
| POST /api/webhooks/stripe     | Raw signed Stripe event                                                                                                                                                                                                      |
| GET /api/admin/attribution    | `?days=30&tests=0`. Needs `Authorization: Bearer ADMIN_TOKEN`                                                                                                                                                                |
| POST /api/admin/operator-keys | `{"kindle_email":"ADDRESS"}`. Needs `Authorization: Bearer ADMIN_TOKEN`                                                                                                                                                      |
| GET /mcp                      | Stateless SSE connection, no queued server events                                                                                                                                                                            |
| POST /mcp                     | JSON-RPC 2.0 request or notification                                                                                                                                                                                         |

Preview accounts send only test books. Preview results include file metadata. Hosted tools accept files through `base64_content` and never read or write local paths. Every key creation starts a separate account, even for the same Kindle address. To revoke a key, set `api_keys.revoked_at` to the current timestamp for its user ID.
