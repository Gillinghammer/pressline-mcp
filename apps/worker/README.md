# Pressline Worker

Run `npm install` and `npm run build` at the repository root, then work in this directory. Put `HASH_SECRET=anything` and `ADMIN_TOKEN=anything` in `.dev.vars`.

```sh
npx wrangler d1 migrations apply pressline-db --local
npm run dev
```

## Who can send email

| Key      | How it is made                                                                          | Can send to                                                               |
| -------- | --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| Preview  | Every public key while billing is closed, and any key without a production subscription | Nobody. It builds previews                                                |
| Paid     | A live key created while billing is open, with an active production subscription        | One `@kindle.com` or `@free.kindle.com` address, after a code confirms it |
| Operator | `npm run admin -- operator-key ADDRESS`                                                 | Addresses in `TEST_RECIPIENT_ALLOWLIST`                                   |

Each key and each subscription stores the Polar environment it was created in. Sending needs both to be `production`, so a sandbox key or a test card payment can never send, even after you open real billing. `users.plan` is an old column that nothing reads.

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

| Name                                                                                      | Kind                | Use                                                                          |
| ----------------------------------------------------------------------------------------- | ------------------- | ---------------------------------------------------------------------------- |
| `HASH_SECRET`                                                                             | Secret              | Required. Keys the hashes in limit counters and verification codes           |
| `ADMIN_TOKEN`                                                                             | Secret              | Protects `/api/admin`. Without it those routes return 404                    |
| `POLAR_ENV`                                                                               | Var                 | `sandbox` or `production`                                                    |
| `POLAR_LIVE_PRODUCT_ID`                                                                   | Var                 | The $5 a month product in Polar production                                   |
| `POLAR_LIVE_WEBHOOK_SECRET`                                                               | Secret              | Signing secret of the production webhook                                     |
| `POLAR_LIVE_CHECKOUT_LINK`                                                                | Secret              | Production Checkout Link for that product                                    |
| `POLAR_SANDBOX_PRODUCT_ID`, `POLAR_SANDBOX_WEBHOOK_SECRET`, `POLAR_SANDBOX_CHECKOUT_LINK` | Var, Secret, Secret | Optional. The same three for Polar Sandbox. Operator keys use them for tests |
| `X_PIXEL_ID`                                                                              | Var                 | Turns on the X Pixel and its consent notice                                  |
| `X_LEAD_EVENT_ID`, `X_PURCHASE_EVENT_ID`                                                  | Var                 | Event IDs from X Events Manager, such as `tw-abc12-def34`                    |
| `FROM_EMAIL`, `FROM_NAME`                                                                 | Var                 | The sender. Onboard the domain to Cloudflare Email Sending first             |

Without the `EMAIL` binding, the Worker falls back to AgentMail (`AGENTMAIL_API_KEY`, `AGENTMAIL_INBOX_ID`) or Resend (`RESEND_API_KEY`, `RESEND_FROM_EMAIL`).

## Open real billing

Until you do this, the site shows a waitlist and nobody can pay.

The production product, Checkout Link, webhook and both production secrets are already set for presslinemcp.com. These steps remain:

1. Colin completes Polar approval for the `invisible-crm` organization. In the production dashboard, open **Finance → Account**, finish the checklist and choose **Submit for review**. Then open the Checkout Link in a browser. If it says "Payments are currently unavailable", stop here. The site cannot detect this, so opening billing would send visitors to a checkout that does not work.
2. In `wrangler.toml`, set `POLAR_ENV = "production"`.
3. In the root `README.md`, update the hosted section and the price in the table at the top. Both say billing is not open yet.
4. At the repository root, run `npm run build && npm run deploy -w @pressline/worker`. Then run `curl https://presslinemcp.com/api/health`. It should say `"billing":"live"`. If it says `misconfigured`, a setting is missing or still belongs to the sandbox, and the site keeps the waitlist up until that is fixed.

After you deploy, you can test it with one real purchase. Create a new key, subscribe, and check that `configure` reports `"access":"paid"`. Then revoke the subscription in Polar and refund it.

### Set up Polar for your own copy

Do this before the steps above if you host your own Worker. Use your own domain in both addresses.

1. In Polar production, create a $5 a month product. Put its ID in `POLAR_LIVE_PRODUCT_ID`.
2. Create a Checkout Link for that product only. Set its success URL to `https://presslinemcp.com/?checkout=success&checkout_id={CHECKOUT_ID}`. Do not add a free trial unless you want trial accounts to send.
3. Add a webhook to `https://presslinemcp.com/api/webhooks/polar` in Raw format. Select API version `2026-10` and every `subscription.*` event. Copy its `whsec_` secret as it is.
4. Set the two production secrets. Leave the `POLAR_SANDBOX_` settings as they are.

   ```sh
   npx wrangler secret put POLAR_LIVE_CHECKOUT_LINK
   npx wrangler secret put POLAR_LIVE_WEBHOOK_SECRET
   ```

### Close signups again

Delete the Checkout Link in Polar, because a link someone saved still takes payments. Then set `POLAR_ENV` back to `sandbox` and deploy. Leave the production product and secrets in place. Keys that already paid keep working, and their renewals and cancellations still arrive. An event belongs to the environment whose secret signed it, whatever `POLAR_ENV` says.

## Campaign attribution

A visit with `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term`, `ref` or `twclid` in the address is stored in `utm_visits`. The browser keeps the ID of its first tagged visit for 30 days and sends it with a waitlist signup or a new key. The `conversions` table then records the first time each account signs up, starts checkout, pays and sends to a Kindle.

In the EEA, the UK and Switzerland the browser keeps the ID only after the visitor accepts the ad notice. Without that, a key still counts for the campaign when it is made on the same page view.

## X Pixel

Paste the pixel ID into `X_PIXEL_ID` and deploy. Visitors then see a notice, and nothing loads from X until they choose Allow. A Global Privacy Control signal counts as a no.

Create a Lead event and a Purchase event in X Events Manager and paste their IDs as well. Without them, the page falls back to the older `twq('track', ...)` call, which X may not count. The page view needs only the pixel ID. A purchase is reported only after Polar's webhook confirms a production payment.

The tag runs in a hidden frame at `/x-pixel`. X's script looks for email fields in its page and sends a hash of what it finds. The frame has no fields, so Kindle and waitlist addresses stay private. Do not move the tag into the landing page.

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
| POST /api/checkout            | Returns a checkout URL for the current key                                                                                                                                                                                   |
| GET /api/checkout/status      | `?checkout_id=ID` says whether the webhook has confirmed that checkout                                                                                                                                                       |
| POST /api/webhooks/polar      | Raw signed Polar event                                                                                                                                                                                                       |
| GET /api/admin/attribution    | `?days=30&tests=0`. Needs `Authorization: Bearer ADMIN_TOKEN`                                                                                                                                                                |
| POST /api/admin/operator-keys | `{"kindle_email":"ADDRESS"}`. Needs `Authorization: Bearer ADMIN_TOKEN`                                                                                                                                                      |
| GET /mcp                      | Stateless SSE connection, no queued server events                                                                                                                                                                            |
| POST /mcp                     | JSON-RPC 2.0 request or notification                                                                                                                                                                                         |

Preview keys never send. Preview results include file metadata. Hosted tools accept files through `base64_content` and never read or write local paths. Every key creation starts a separate account, even for the same Kindle address. To revoke a key, set `api_keys.revoked_at` to the current timestamp for its user ID.
