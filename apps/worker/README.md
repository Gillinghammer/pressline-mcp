# Pressline Worker

Run `npm install` and `npm run build` at the repository root, then work in this directory.

```sh
npx wrangler d1 migrations apply pressline-db --local
npm run dev
```

Open the landing page to create a test key. The key is displayed once. Save it before leaving the page. Run `configure` in your MCP client to see sender approval instructions.

## Configuration

Local development reads secrets from `.dev.vars` in this directory. For deployment, use `npx wrangler secret put NAME` for each value.

- Mail goes through the Cloudflare Email Sending binding `EMAIL` in `wrangler.toml`, from `FROM_EMAIL` and `FROM_NAME`. Onboard the sending domain in Cloudflare first. Sending to any recipient needs the Workers Paid plan.
- Real sends only go to `@kindle.com` and `@free.kindle.com` addresses, plus any listed in `TEST_RECIPIENT_ALLOWLIST` (comma-separated) under `[vars]`. Previews work with any address.
- Without that binding, the Worker falls back to AgentMail or Resend. Set both `AGENTMAIL_API_KEY` and `AGENTMAIL_INBOX_ID`, or both `RESEND_API_KEY` and `RESEND_FROM_EMAIL`. AgentMail takes precedence. Use the inbox email as the inbox ID so the setup guide shows the right sender.
- The landing page uses the Polar Sandbox Checkout Link in `src/billing.ts`. Each new key gets a copy of that link with its account ID as `reference_id`. Polar copies the value to the subscription and the webhook uses it to activate the account. A checkout opened without a key has no reference and activates nothing.
- Configure a sandbox webhook at `https://YOUR_WORKER/api/webhooks/polar` for subscription events. Set `POLAR_WEBHOOK_SECRET` to its signing secret and `POLAR_PRODUCT_ID` to the **$5 USD/month Hosted** product. Both are required for activation. Scheduled cancellations keep access through the paid period.
- `POST /api/checkout` creates a checkout session through the API instead of the link. It also needs `POLAR_ACCESS_TOKEN`.
- In Polar, set the Checkout Link's success URL to `https://YOUR_WORKER/?checkout=success` to show the confirmation notice on return.
- Set `X_PIXEL_ID` under `[vars]` in `wrangler.toml` to load the X tag on the landing page. While it is empty, the page's only third-party requests are to Pulse analytics at `pulse.gillingh.am`. Self-deployers should remove that tag from `src/landing.ts`. Check whether your visitors need a consent prompt before you turn it on.
- For remote D1, run `npx wrangler d1 create pressline-db`, replace the database ID in `wrangler.toml`, then run `npx wrangler d1 migrations apply pressline-db --remote` and `npm run deploy`.

## Before you launch

**Sandbox checkout can enable real email.** Anyone with a test card can activate a key. Restrict the deployment to trusted testers, use a test inbox and set Cloudflare rate limits before exposing it. The API creates independent accounts without verifying email ownership, so an activated key can email any Kindle address, or any address in `TEST_RECIPIENT_ALLOWLIST`, from your domain. Use production billing and account verification before opening paid signups.

## API

Send JSON bodies. Use `Authorization: Bearer <api_key>` on checkout and MCP calls.

| Method and path          | Request                                                                                                                                                                                                                                            |
| ------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET /api/health          | Public health probe                                                                                                                                                                                                                                |
| POST /api/keys           | `{"kindle_email":"reader@kindle.com","mode":"test"}` returns a new key, its checkout link, the sender address to approve and four client configurations. Omitted mode defaults to live. A `note` appears when the address is not a Kindle address. |
| POST /api/track          | Optional utm_source, utm_medium, utm_campaign, utm_content, utm_term and ref strings                                                                                                                                                               |
| POST /api/checkout       | Returns a sandbox checkout ID and URL for the current account                                                                                                                                                                                      |
| POST /api/webhooks/polar | Raw signed Polar event                                                                                                                                                                                                                             |
| GET /mcp                 | Stateless SSE connection, no queued server events                                                                                                                                                                                                  |
| POST /mcp                | JSON-RPC 2.0 request or notification                                                                                                                                                                                                               |

Test keys always run in preview mode. Live keys can preview with `dry_run: true` before subscribing. Preview results include file metadata. Hosted tools accept files through `base64_content` and never read or write local paths. Every key creation starts a separate account, even for the same Kindle address. To revoke a key, set `api_keys.revoked_at` to the current timestamp for its user ID.
