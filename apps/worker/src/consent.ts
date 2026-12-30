import { z } from 'zod'
import type { Env } from './env.js'
import { digest } from './keys.js'
import { css } from './landing-styles.js'
import { bodyLimit, limitBurst, network, readText, reserve, wholeService } from './limits.js'
import { authorizeEmail, type Grant } from './oauth.js'

const expires = () => Date.now() + 15 * 60_000
const escapeText = (text: string) =>
  text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

function page(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html>
<html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Connect to Pressline</title>
<style>${css}
main{max-width:33rem;margin:8vh auto;padding:1.25rem;overflow-wrap:anywhere}
h1{font-size:clamp(2.5rem,9vw,3.5rem);margin-top:1rem;padding-top:1.5rem;border-top:2px solid}
p,form{margin-top:1.25rem}
input[type=email]{display:block;width:100%;font:inherit;padding:.75rem;border:1px solid;border-radius:6px;margin:.5rem 0 1rem}
</style>
</head><body><main>
<div class="word">Pressline</div>
<h1>${title}</h1>
${body}
</main></body></html>`,
    {
      status,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-transform',
        'Referrer-Policy': 'strict-origin',
        'X-Robots-Tag': 'noindex',
        // form-action 'self' can block the redirect back to the client after consent.
        'Content-Security-Policy':
          "default-src 'none'; base-uri 'none'; frame-ancestors 'none'; font-src 'self'; style-src 'unsafe-inline'",
      },
    },
  )
}

const expired = () =>
  page(
    'Start again',
    '<p>This link only works once in the browser where you signed in. Go back to your app to request a new link.</p>',
    400,
  )

type Flow = { grant_json: string; email: string }

export async function consent(request: Request, env: Env, grant?: Grant): Promise<Response> {
  const url = new URL(request.url)
  await limitBurst(request, env, 'signin')
  const cookie = /(?:^|;\s*)__Host-pressline=([a-f0-9-]{36})(?:;|$)/.exec(
    request.headers.get('Cookie') ?? '',
  )?.[1]
  const browser = cookie ?? crypto.randomUUID()
  const browserHash = await digest(browser)
  const next = crypto.randomUUID()
  const hidden = `<input type="hidden" name="token" value="${next}">`

  if (grant) {
    await env.DB.prepare(
      "INSERT INTO oauth_consent(token_hash,browser_hash,step,grant_json,expires_ms) VALUES(?,?,'email',?,?)",
    )
      .bind(await digest(next), browserHash, JSON.stringify(grant), expires())
      .run()
    const response = page(
      'Sign in to Pressline',
      `
      <p>To connect ${escapeText(grant.client_name)}, enter your email. We’ll send you a link to sign in or create an account.</p>
      <form action="/authorize" method="post">${hidden}
      <label for="email">Your email address</label>
      <input id="email" name="email" type="email" autocomplete="email" maxlength="254" required>
      <button class="btn solid">Email me a link</button></form>`,
    )
    response.headers.set(
      'Set-Cookie',
      `__Host-pressline=${browser}; Path=/; Max-Age=2700; Secure; HttpOnly; SameSite=Lax`,
    )
    return response
  }

  // A mail scanner or someone following an unsolicited link cannot advance this flow.
  if (!cookie)
    return page(
      'Open the link in the same browser',
      '<p>Copy the link from your email and paste it into the browser where you requested it. If you blocked cookies, allow them and start again.</p>',
      400,
    )
  const form =
    request.method === 'POST'
      ? new URLSearchParams(await readText(request, bodyLimit.small))
      : url.searchParams
  const tokenHash = await digest(form.get('token') ?? '')
  if (url.pathname === '/authorize') {
    const address = z.email().max(254).toLowerCase().safeParse(form.get('email')?.trim())
    if (!address.success)
      return page(
        'Check your email address',
        '<p>Go back and enter a valid email address.</p>',
        400,
      )
    if (!env.EMAIL) return page('Sign-in is unavailable', '<p>Please try again later.</p>', 503)
    const email = address.data
    const row = await env.DB.prepare(
      `UPDATE oauth_consent SET step='magic', email=?, token_hash=?, expires_ms=?
       WHERE token_hash=? AND browser_hash=? AND step='email' AND expires_ms>? RETURNING 1 AS ok`,
    )
      .bind(email, await digest(next), expires(), tokenHash, browserHash, Date.now())
      .first()
    if (!row) return expired()
    const refused = await reserve(env, [
      ['signin-ip', network(request), 12, 3600, 'network'],
      ['signin-email', email, 3, 3600, 'email'],
      wholeService(env),
    ])
    if (!refused) {
      try {
        await env.EMAIL.send({
          from: { name: 'Pressline', email: 'send@presslinemcp.com' },
          to: email,
          subject: 'Sign in to Pressline',
          text: `Open this link in the browser where you started signing in. It works once and expires in 15 minutes.\n\n${url.origin}/magic?token=${next}\n\nIf you didn’t request this link, ignore this email. Never share this link.`,
        })
      } catch {
        // Delivery errors can include the recipient address.
        console.error('Could not send a Pressline sign-in link')
      }
    }
    return page(
      'Check your inbox',
      '<p>Open the link in this browser within 15 minutes. If you don’t see it, check your spam folder or try again in an hour.</p>',
    )
  }

  if (url.pathname === '/magic') {
    if (request.method !== 'GET') return expired()
    const row = await env.DB.prepare(
      `UPDATE oauth_consent SET step='consent', token_hash=?, expires_ms=?
       WHERE token_hash=? AND browser_hash=? AND step='magic' AND expires_ms>? RETURNING grant_json,email`,
    )
      .bind(await digest(next), expires(), tokenHash, browserHash, Date.now())
      .first<Flow>()
    if (!row) return expired()
    const client: Grant = JSON.parse(row.grant_json)
    return page(
      `Connect ${escapeText(client.client_name)} to Pressline`,
      `
      <p>You’re signed in as ${escapeText(row.email)}. This app can change your Kindle settings and send books using your account.</p>
      <p>Only allow access if you trust the app. You’ll return to <code>${escapeText(client.redirect_uri)}</code>.</p>
      <form action="/consent" method="post" class="acts">${hidden}
      <button class="btn solid" name="decision" value="allow">Allow</button>
      <button class="btn" name="decision" value="cancel">Cancel</button></form>`,
    )
  }

  const decision = form.get('decision')
  if (decision !== 'allow' && decision !== 'cancel') return expired()
  const row = await env.DB.prepare(
    `DELETE FROM oauth_consent WHERE token_hash=? AND browser_hash=? AND step='consent'
     AND expires_ms>? RETURNING grant_json,email`,
  )
    .bind(tokenHash, browserHash, Date.now())
    .first<Flow>()
  if (!row) return expired()
  return authorizeEmail(env, JSON.parse(row.grant_json), row.email, decision === 'allow')
}
