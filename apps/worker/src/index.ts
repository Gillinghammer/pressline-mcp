import { useRenderer } from '@pressline/core'
import renderer from '@resvg/resvg-wasm/index_bg.wasm'
import { oauth } from './oauth.js'
import { z } from 'zod'
import { admin } from './admin.js'
import { note, track, visitId } from './attribution.js'
import {
  billingStatus,
  checkout,
  checkoutPlan,
  checkoutStatus,
  selling,
  webhook,
} from './billing.js'
import { HttpError, json, type Env } from './env.js'
import { findUser, insertKey } from './keys.js'
import { limitBurst, limitDaily, readJson, readText, bodyLimit } from './limits.js'
import { kindleEmail, kindleNote, mcp, runScheduled, sender } from './mcp.js'
import { install } from './install.js'
import { landing } from './landing.js'
import { privacy, terms } from './legal.js'
import { cleanId, pixelFrame, textPage } from './page.js'
import { hostedSetup } from './setup.js'

useRenderer(renderer)

// The EEA, the UK and Switzerland. An unknown country counts too.
const consentRegions = new Set(
  (
    'AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE ' +
    'IS LI NO GB GG JE IM GI CH AX GF GP MQ YT RE MF'
  ).split(' '),
)
const asksFirst = (request: Request) => {
  const country = request.cf?.country
  // Cloudflare uses XX for unknown and T1 for Tor.
  return !country || country === 'XX' || country === 'T1' || consentRegions.has(String(country))
}

async function createKey(request: Request, env: Env, origin: string) {
  await limitBurst(request, env, 'keys')
  const body = z
    .strictObject({
      kindle_email: kindleEmail,
      mode: z.enum(['test', 'live']).default('live'),
      visit_id: visitId,
    })
    .parse(await readJson(request))
  await limitDaily(request, env, 'keys', 10)
  const { kindle_email } = body
  const open = selling(env)
  // Until real billing opens, every public key is a permanent preview key.
  const mode = open ? body.mode : 'test'
  const { api_key } = await insertKey(env, { kindle_email, mode, visit_id: body.visit_id })
  const url = origin + '/mcp'
  return json(
    {
      api_key,
      mode,
      kindle_email,
      note: kindleNote(kindle_email),
      mcp_url: url,
      sender: sender(env),
      billing: open ? 'open' : 'opens_soon',
      setup: hostedSetup(url, api_key),
    },
    201,
  )
}

async function joinWaitlist(request: Request, env: Env) {
  await limitBurst(request, env, 'waitlist')
  const { email, visit_id } = z
    .strictObject({ email: z.email().max(254).toLowerCase(), visit_id: visitId })
    .parse(await readJson(request))
  await limitDaily(request, env, 'waitlist', 10)
  await env.DB.prepare(
    `INSERT OR IGNORE INTO waitlist(email,visit_id)
    VALUES(?,(SELECT visit_id FROM utm_visits WHERE visit_id=?))`,
  )
    .bind(email, visit_id ?? null)
    .run()
  // The reply is the same for a new and a known address.
  return json({ ok: true })
}

// Claude's guide to connectors warns that a strict Origin check can turn its own requests away. Only
// /mcp lets these through, and it still requires a bearer token.
const claude = /^https:\/\/(?:[\w-]+\.)*(?:claude\.ai|claude\.com|anthropic\.com)$/

async function route(request: Request, env: Env, ctx: ExecutionContext) {
  const response = await oauth(request, env, ctx)
  if (response) return response
  const { origin, hostname, pathname, search } = new URL(request.url)
  const source = request.headers.get('Origin')
  if (source && source !== origin && !(pathname === '/mcp' && claude.test(source)))
    return json({ error: 'Origin not allowed' }, 403)
  // Link checkers probe with HEAD. The runtime drops the body.
  const method = request.method === 'HEAD' ? 'GET' : request.method
  if (
    hostname === 'www.presslinemcp.com' &&
    method === 'GET' &&
    !/^\/(?:api|mcp)(?:\/|$)/.test(pathname)
  )
    return Response.redirect('https://presslinemcp.com' + pathname + search, 301)
  const route = method + ' ' + pathname
  if (pathname.startsWith('/api/admin/')) return admin(request, env, route)
  switch (route) {
    case 'GET /':
      return landing({
        origin,
        open: selling(env),
        askFirst: asksFirst(request),
        pixel: !!cleanId(env.X_PIXEL_ID),
      })
    case 'GET /install':
      return install({ origin, open: selling(env), sender: sender(env) })
    case 'GET /x-pixel': {
      const pixel = cleanId(env.X_PIXEL_ID)
      if (!pixel) return json({ error: 'Not found' }, 404)
      return pixelFrame(pixel, cleanId(env.X_LEAD_EVENT_ID), cleanId(env.X_PURCHASE_EVENT_ID))
    }
    case 'GET /privacy':
      return textPage(
        pathname,
        'Privacy policy',
        'What Pressline stores about you, why, and how to have it removed.',
        privacy(sender(env)),
      )
    case 'GET /terms':
      return textPage(
        pathname,
        'Terms of service',
        'The rules for using the hosted Pressline server and website.',
        terms(selling(env)),
      )
    case 'GET /api/checkout/status':
      await limitBurst(request, env, 'status')
      return checkoutStatus(env, new URL(request.url).searchParams.get('checkout_id'))
    case 'GET /api/health': {
      // Keys, limits and sends all need the hash secret, so report a deployment without it.
      const ok = !!env.HASH_SECRET
      return json({ ok, service: 'pressline-mcp', billing: billingStatus(env) }, ok ? 200 : 503)
    }
    case 'POST /api/keys':
      return createKey(request, env, origin)
    case 'POST /api/waitlist':
      return joinWaitlist(request, env)
    case 'POST /api/track':
      return track(request, env)
    case 'POST /api/webhooks/stripe':
      return webhook(request, env)
    case 'POST /api/checkout':
    case 'GET /mcp':
    case 'POST /mcp': {
      const user = await findUser(request, env)
      if (!user)
        return Response.json(
          { error: 'Unauthorized' },
          {
            status: 401,
            headers: {
              'WWW-Authenticate':
                pathname === '/mcp'
                  ? `Bearer realm="pressline", resource_metadata="${origin}/.well-known/oauth-protected-resource"`
                  : 'Bearer',
            },
          },
        )
      const burst = await env.RATE_KEY?.limit({ key: user.id })
      if (burst && !burst.success)
        throw new HttpError(429, 'Too many requests for this key. Try again in a minute.')
      if (pathname === '/mcp') return mcp(request, user, env)
      const raw = await readText(request, bodyLimit.small)
      const { plan } = z.strictObject({ plan: checkoutPlan }).parse(raw ? JSON.parse(raw) : {})
      const url = await checkout(env, user, plan)
      await note(env, user.id, 'checkout')
      return json({ url }, 201)
    }
    default:
      return json({ error: 'Not found' }, 404)
  }
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext) {
    try {
      return await route(request, env, ctx)
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status)
      if (error instanceof SyntaxError || error instanceof z.ZodError)
        return json({ error: 'Invalid request' }, 400)
      console.error(error)
      return json({ error: 'Unable to complete request' }, 500)
    }
  },
  async scheduled(event: { cron: string; scheduledTime: number } | null, env: Env) {
    if (event?.cron === '0 * * * *') return runScheduled(env, new Date(event.scheduledTime))
    await env.DB.prepare('DELETE FROM oauth_consent WHERE expires_ms<?').bind(Date.now()).run()
    await env.DB.prepare('DELETE FROM counters WHERE expires_ms<?').bind(Date.now()).run()
  },
}
