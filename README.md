# Pressline

Pressline is an MCP server that sends reading to your Kindle. Give your AI agent a link, a draft or a file. Pressline builds an EPUB with a cover and a linked table of contents, then emails it to your Send-to-Kindle address.

You can run it two ways. Both use the same EPUB builder and the same eleven tools.

|                 | Self-hosted                        | Hosted                                                                |
| --------------- | ---------------------------------- | --------------------------------------------------------------------- |
| Price           | $0, MIT license                    | $5 a month or $50 a year (billing opens soon, previews only until then)             |
| Runs on         | Your computer, over stdio          | Cloudflare Workers, Streamable HTTP at `https://presslinemcp.com/mcp` |
| Email           | Your SMTP, Resend or AgentMail     | Included                                                              |
| Amazon approval | Approve your own sending address   | Approve `send@presslinemcp.com`                                       |
| Send log        | `~/.pressline/history.json`        | Cloudflare D1                                                         |
| Files           | Reads and saves files on your disk | Accepts base64 uploads                                                |

## Contents

- [Tools](#tools)
- [Self-hosted quickstart](#self-hosted-quickstart)
- [Hosted quickstart](#hosted-quickstart)
- [Amazon approval](#amazon-approval)
- [Self-hosted email](#self-hosted-email)
- [Development](#development)
- [Deploy your own Worker](#deploy-your-own-worker)
- [Limits and security](#limits-and-security)
- [License](#license)

## Tools

| Tool                | What it does                                                          | Main inputs                                                                          |
| ------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `send_url`          | Fetches a public web page, extracts the article and sends it          | `url`, optional `title`                                                              |
| `send_article`      | Sends Markdown or HTML                                                | `title`, `content`, optional `format`, `author`, `source`, `source_url`              |
| `add_feed` / `remove_feed` | Follow or stop following a feed | `url` |
| `list_feeds` | Show feeds, schedule and last issue | None |
| `set_digest_schedule` | Choose when your daily newspaper arrives | `enabled`, `timezone`, optional `time` |
| `send_digest_now` | Build an issue from new feed stories | Optional `dry_run` |
| `send_digest`       | Binds 1 to 30 items into one edition, in order                        | `title`, `items` (each has a `url` or `content`), optional `subtitle`, `issue_label` |
| `send_file`         | Sends PDF and EPUB unchanged. Wraps PNG, JPEG or static SVG in a book | `filename` and one of `base64_content` or `file_path`, optional `title`, `notes`     |
| `list_recent_sends` | Lists sends and previews, newest first                                | optional `limit`, 1 to 100                                                           |
| `configure`         | Shows or changes settings and returns the Amazon setup steps          | optional `kindle_email`, `provider`, `from_email`, `show_setup_guide`                |

The five send tools also take `dry_run`. A dry run builds the edition and skips the email. The four self-hosted tools for individual files, articles, links and custom digests accept `save_path`, which writes a copy to disk and never overwrites an existing file.

`file_path`, `save_path`, `provider` and `from_email` are self-hosted only.

## Self-hosted quickstart

You need Node.js 22 or newer.

```sh
git clone https://github.com/Gillinghammer/pressline-mcp.git
cd pressline-mcp
npm install
npm run build
```

Add the server to your client. Replace `/path/to` with the folder you cloned into.

### Claude Code

```sh
claude mcp add --scope user pressline -- node /path/to/pressline-mcp/packages/mcp-stdio/dist/index.js
```

### Claude Desktop

Open Settings, then Developer, then Edit Config. Add this to `claude_desktop_config.json` and restart the app.

```json
{
  "mcpServers": {
    "pressline": {
      "command": "node",
      "args": ["/path/to/pressline-mcp/packages/mcp-stdio/dist/index.js"]
    }
  }
}
```

### Cursor

Add the same JSON to `~/.cursor/mcp.json`, or to `.cursor/mcp.json` inside one project.

### Codex

Add this to `~/.codex/config.toml`.

```toml
[mcp_servers.pressline]
command = "node"
args = ["/path/to/pressline-mcp/packages/mcp-stdio/dist/index.js"]
```

### Try it

A new install uses the `dry_run` provider, so you can test it before setting up email. Ask your agent:

> Use Pressline to turn these notes into an article and save it to ~/Desktop/notes.epub.

Open the file in any EPUB reader. When you are ready to send, set up [email](#self-hosted-email) and [Amazon approval](#amazon-approval).

### Daily newspaper

Ask your MCP client to call `add_feed` with an RSS or Atom URL or a Substack home page. Use `list_feeds` to see the saved URLs and `remove_feed` to drop one. Try `send_digest_now` with `dry_run: true` to build a preview without advancing the issue number. Omit it to use your configured provider. A successful save to disk counts as an issue. Empty issues are skipped.

Set the schedule through `set_digest_schedule`, for example `{"enabled":true,"time":"06:30","timezone":"America/New_York"}`. Time defaults to 06:00. Set enabled to false with the same timezone to stop. Feed URLs, schedule and issue history live in `~/.pressline/newspaper.json` (or under `PRESSLINE_HOME`).

For self-hosting, run the following command from cron or launchd. This crontab example checks every five minutes. Use the absolute path to your installed binary and give cron the same Node PATH, home directory and provider environment as the MCP server.

```cron
*/5 * * * * /absolute/path/to/pressline-mcp digest --if-due
```

From a built checkout use `node packages/mcp-stdio/dist/index.js digest --if-due`. Hosted accounts use an hourly check, so delivery can be up to an hour after the selected time. Scheduled email requires an active subscription and a verified Kindle or an operator key with an approved test inbox.

## Hosted quickstart

Hosted will cost $5 a month or $50 a year. **Billing is not open yet.** Until it opens, hosted keys build previews and never send email. Join the waitlist at [presslinemcp.com](https://presslinemcp.com/#waitlist), or [run it yourself](#self-hosted-quickstart) to send today.

1. Open [presslinemcp.com](https://presslinemcp.com).
2. Enter your Send-to-Kindle address and create an API key. The page shows the key once, so save it.
3. Copy the snippet for your client. The page fills in your key.
4. Ask your agent for a `dry_run` to see an edition.

When billing opens, three more steps turn on sending:

1. Create a new key and choose Subscribe for monthly billing. For annual billing, call hosted `configure` with `{"start_checkout":true,"plan":"year"}`. A key made before billing opened stays a preview key.
2. [Approve the sender address](#amazon-approval), `send@presslinemcp.com`.
3. Ask your agent to verify your Kindle. Pressline sends a 6 digit code to it, and you read the code back to your agent.

Paid keys only send to a verified `@kindle.com` or `@free.kindle.com` address.

The remote MCP endpoint is `https://presslinemcp.com/mcp`. In the snippets below, replace `YOUR_API_KEY`.

### Claude Code

```sh
claude mcp add --scope user --transport http pressline https://presslinemcp.com/mcp --header "Authorization: Bearer YOUR_API_KEY"
```

### Claude Desktop

The config file starts local commands, so [`mcp-remote`](https://www.npmjs.com/package/mcp-remote) connects it to the hosted server.

```json
{
  "mcpServers": {
    "pressline": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://presslinemcp.com/mcp",
        "--header",
        "Authorization:${AUTH_HEADER}"
      ],
      "env": { "AUTH_HEADER": "Bearer YOUR_API_KEY" }
    }
  }
}
```

### Cursor

```json
{
  "mcpServers": {
    "pressline": {
      "url": "https://presslinemcp.com/mcp",
      "headers": { "Authorization": "Bearer YOUR_API_KEY" }
    }
  }
}
```

### Codex

```toml
[mcp_servers.pressline]
url = "https://presslinemcp.com/mcp"
http_headers = { Authorization = "Bearer YOUR_API_KEY" }
```

To keep the key out of the file, replace the `http_headers` line with `bearer_token_env_var = "PRESSLINE_API_KEY"` and export that variable.

## Amazon approval

Amazon only accepts documents from senders you have approved. You do this once per sending address.

1. Open [Manage Your Content and Devices](https://www.amazon.com/hz/mycd/myx) on Amazon. Choose **Preferences**, then **Personal Document Settings**.
2. Under **Send-to-Kindle E-Mail Settings**, find the address for your device. It ends in `@kindle.com`. Give that address to Pressline.
3. Under **Approved Personal Document E-mail List**, choose **Add a new approved e-mail address**. Enter the address Pressline sends from and save.

The sender address depends on your setup:

| Setup       | Address to approve                                 |
| ----------- | -------------------------------------------------- |
| Hosted      | `send@presslinemcp.com`                            |
| SMTP, Gmail | `SMTP_FROM_EMAIL`, or `from_email` if you set it   |
| Resend      | `RESEND_FROM_EMAIL`, or `from_email` if you set it |
| AgentMail   | Your inbox address                                 |

If a book does not arrive, check that the approved address matches the sender exactly. Then look in your email for a verification request from Amazon.

## Self-hosted email

Setup has two parts. Put credentials in the MCP server's environment, then ask your agent to choose the provider:

> Configure Pressline with my Kindle address yourname@kindle.com and the smtp provider.

Pressline stores the choice in `~/.pressline/config.json`. It never writes credentials there.

| Provider       | Environment variables                                                                |
| -------------- | ------------------------------------------------------------------------------------ |
| `dry_run`      | None. This is the default                                                            |
| `save_to_disk` | None. Saves to `~/.pressline/books`                                                  |
| `smtp`         | `SMTP_HOST`, `SMTP_FROM_EMAIL`, optional `SMTP_PORT` (587), `SMTP_USER`, `SMTP_PASS` |
| `resend`       | `RESEND_API_KEY`, `RESEND_FROM_EMAIL`                                                |
| `agentmail`    | `AGENTMAIL_API_KEY`, `AGENTMAIL_INBOX_ID`                                            |

Set `PRESSLINE_HOME` to move the `~/.pressline` folder.

### Gmail

Turn on 2-Step Verification for your Google account, then create an [App Password](https://myaccount.google.com/apppasswords). Use it as `SMTP_PASS`. Your normal password will not work.

```json
{
  "mcpServers": {
    "pressline": {
      "command": "node",
      "args": ["/path/to/pressline-mcp/packages/mcp-stdio/dist/index.js"],
      "env": {
        "SMTP_HOST": "smtp.gmail.com",
        "SMTP_PORT": "587",
        "SMTP_USER": "you@gmail.com",
        "SMTP_PASS": "your-app-password",
        "SMTP_FROM_EMAIL": "you@gmail.com"
      }
    }
  }
}
```

In Codex, the same variables go in a table:

```toml
[mcp_servers.pressline.env]
SMTP_HOST = "smtp.gmail.com"
SMTP_USER = "you@gmail.com"
SMTP_PASS = "your-app-password"
SMTP_FROM_EMAIL = "you@gmail.com"
```

In Claude Code, pass each one with `-e`:

```sh
claude mcp add --scope user pressline \
  -e SMTP_HOST=smtp.gmail.com \
  -e SMTP_USER=you@gmail.com \
  -e SMTP_PASS=your-app-password \
  -e SMTP_FROM_EMAIL=you@gmail.com \
  -- node /path/to/pressline-mcp/packages/mcp-stdio/dist/index.js
```

Port 465 uses implicit TLS. Every other port requires STARTTLS.

### Resend

Verify a sending domain in [Resend](https://resend.com), create an API key and use an address on that domain.

```json
"env": {
  "RESEND_API_KEY": "re_...",
  "RESEND_FROM_EMAIL": "books@yourdomain.com"
}
```

### AgentMail

Create an inbox in [AgentMail](https://agentmail.to). The inbox ID is its email address.

```json
"env": {
  "AGENTMAIL_API_KEY": "...",
  "AGENTMAIL_INBOX_ID": "yourname@agentmail.to"
}
```

## Development

```text
packages/core        Article extraction, EPUB builder, image conversion, mail APIs
packages/mcp-stdio   Self-hosted MCP server
apps/worker          Hosted MCP server, API, billing webhook and landing page
scripts              EPUB validation, the landing page specimen and the share image
```

| Command              | What it does                                                                                                           |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `npm run build`      | Compiles all three packages                                                                                            |
| `npm test`           | Builds the libraries and runs every test. Mail and billing APIs are mocked                                             |
| `npm run typecheck`  | Checks types                                                                                                           |
| `npm run check:epub` | Builds three sample books and validates them. Needs [EPUBCheck](https://www.w3.org/publishing/epubcheck/) on your PATH |
| `npm run admin`      | Operator commands for the hosted service. See the [Worker guide](apps/worker/README.md#operator-commands)              |
| `npm run specimen`   | Rebuilds the landing page specimen. Run it after changing EPUB layout or styles                                        |
| `npm run share-card` | Redraws the share image from `scripts/share-card/card.html`. Needs `chrome-headless-shell`                             |

To run the Worker locally:

```sh
cd apps/worker
npx wrangler d1 migrations apply pressline-db --local
npm run dev
```

Put local secrets in `apps/worker/.dev.vars`. Git ignores that file.

You can also use the EPUB builder on its own. It runs in Node and in Workers.

```js
import { markdownToArticle, buildSingleArticleEpub } from '@pressline/core'
import { writeFile } from 'node:fs/promises'

const story = markdownToArticle({ title: 'Field notes', content: '## Arrival\n\nAt dawn.' })
await writeFile('notes.epub', await buildSingleArticleEpub(story))
```

## Deploy your own Worker

Run `npm install` and `npm run build` at the repository root first.

```sh
cd apps/worker
npx wrangler login
npx wrangler d1 create pressline-db
```

`wrangler.toml` is set up for presslinemcp.com. Before you deploy your own copy, change these values:

- `database_id`: the ID the last command printed
- `routes`: your own domains, or remove the list to use a `workers.dev` address
- `FROM_EMAIL` and `FROM_NAME`: an address on a domain you have onboarded to [Cloudflare Email Sending](https://developers.cloudflare.com/email-service/)
- `TEST_RECIPIENT_ALLOWLIST`: your own test inboxes, or an empty string. Only operator keys can send to them
- `namespace_id` under `[[ratelimits]]`: numbers you do not use in another Worker
- Set `STRIPE_PRICE_MONTHLY` and `STRIPE_PRICE_YEARLY` to your recurring price IDs. Keep `STRIPE_ENV` at `test` until ready to open checkout. Configure `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET` as Worker secrets for the matching environment. Register `/api/webhooks/stripe` for Checkout completion, subscription creation, updates and deletion, and paid and failed invoices.
- The operator name, contact address and policies in `src/legal.ts` and `src/page.ts`
- `site` in `src/page.ts`: your own address, which link previews point to. `npm run share-card` redraws the image

Then set the two required secrets, create the tables and deploy. Use a long random value for each, such as the output of `openssl rand -hex 32`.

```sh
npx wrangler secret put HASH_SECRET
npx wrangler secret put ADMIN_TOKEN
npx wrangler d1 migrations apply pressline-db --remote
npm run deploy
```

To send through Resend instead, remove the `[[send_email]]` block and set the `RESEND_API_KEY` and `RESEND_FROM_EMAIL` secrets with `npx wrangler secret put`.

Check it with `curl https://YOUR_WORKER/api/health`. It returns `"ok": false` if `HASH_SECRET` is missing.

The [Worker guide](apps/worker/README.md) covers who can send, opening real billing, campaign reports, the X Pixel and the HTTP API.

## Limits and security

- Web pages can be up to 5 MB. Files can be up to 25 MB. Hosted email has a 25 MiB message limit after encoding, so hosted files need to stay under about 18 MB.
- Each image has an 8 second timeout and a 3 MB limit. One edition tries up to 48 images and embeds up to 12 MB of them.
- RGB and RGBA PNGs up to three megapixels are converted to grayscale, and so are the colors in static SVG. JPEGs are left for the Kindle to convert.
- Scripts and interactive charts cannot run in a book. Pressline links back to the web version where it can.
- `send_url` needs a page that loads without signing in. For a PDF link, download the file and use `send_file`.
- Pressline rejects private IP addresses and checks every redirect. A DNS name can still resolve to a private address, so restrict outbound network access if you run it for untrusted users.
- The stdio server can read and write files as you. Connect it only to clients you trust.
- Hosted keys have daily limits. A preview key builds 30 editions a day from files up to about 5 MB. A paid key builds 200, and sends 10 an hour, 40 a day and 500 in 30 days.
- The hosted service stores a hash of each API key. The key itself is never stored.

## License

[MIT](LICENSE) © 2026 Colin Gillingham

The landing page fonts, Libre Caslon Condensed and Libre Franklin, use the SIL Open Font License. Their license files sit beside them in `apps/worker/public/fonts`.

Kindle is a trademark of Amazon. Pressline is an independent project.
