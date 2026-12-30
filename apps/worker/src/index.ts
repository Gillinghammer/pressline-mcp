import { z } from 'zod'
import { admin } from './admin.js'
import { billingStatus, checkout, selling, webhook } from './billing.js'
import { HttpError, json, type Env } from './env.js'
import { findUser, insertKey } from './keys.js'
import { limitBurst, limitDaily, readJson } from './limits.js'
import { kindleEmail, kindleNote, mcp, sender } from './mcp.js'
import { landing } from './landing.js'
import { hostedSetup } from './setup.js'

const tracking = z.string().max(256).nullish()
const visit = z.object({
  utm_source: tracking,
  utm_medium: tracking,
  utm_campaign: tracking,
  utm_content: tracking,
  utm_term: tracking,
  ref: tracking,
})

async function createKey(request: Request, env: Env, origin: string) {
  await limitBurst(request, env, 'keys')
  const body = z
    .strictObject({
      kindle_email: kindleEmail,
      mode: z.enum(['test', 'live']).default('live'),
    })
    .parse(await readJson(request))
  await limitDaily(request, env, 'keys', 10)
  const { kindle_email } = body
  const open = selling(env)
  // Until real billing opens, every public key is a permanent preview key.
  const mode = open ? body.mode : 'test'
  const { api_key } = await insertKey(env, { kindle_email, mode })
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
  const { email } = z
    .strictObject({ email: z.email().max(254).toLowerCase() })
    .parse(await readJson(request))
  await limitDaily(request, env, 'waitlist', 10)
  await env.DB.prepare('INSERT OR IGNORE INTO waitlist(email) VALUES(?)').bind(email).run()
  // The reply is the same for a new and a known address.
  return json({ ok: true })
}

async function route(request: Request, env: Env) {
  const { origin, hostname, pathname, search } = new URL(request.url)
  const source = request.headers.get('Origin')
  if (source && source !== origin) return json({ error: 'Origin not allowed' }, 403)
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
      return landing(origin, sender(env), selling(env), env.X_PIXEL_ID)
    case 'GET /api/health': {
      // Keys, limits and sends all need the hash secret, so report a deployment without it.
      const ok = !!env.HASH_SECRET
      return json({ ok, service: 'pressline-mcp', billing: billingStatus(env) }, ok ? 200 : 503)
    }
    case 'POST /api/keys':
      return createKey(request, env, origin)
    case 'POST /api/waitlist':
      return joinWaitlist(request, env)
    case 'POST /api/track': {
      await limitBurst(request, env, 'track')
      const v = visit.parse(await readJson(request))
      await limitDaily(request, env, 'track', 100)
      await env.DB.prepare(
        `INSERT INTO utm_visits(utm_source,utm_medium,utm_campaign,utm_content,utm_term,ref)
        VALUES(?,?,?,?,?,?)`,
      )
        .bind(
          v.utm_source ?? null,
          v.utm_medium ?? null,
          v.utm_campaign ?? null,
          v.utm_content ?? null,
          v.utm_term ?? null,
          v.ref ?? null,
        )
        .run()
      return json({ ok: true })
    }
    case 'POST /api/webhooks/polar':
      return webhook(request, env)
    case 'POST /api/checkout':
    case 'GET /mcp':
    case 'POST /mcp': {
      const user = await findUser(request, env)
      if (!user)
        return Response.json(
          { error: 'Unauthorized' },
          { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } },
        )
      const burst = await env.RATE_KEY?.limit({ key: user.id })
      if (burst && !burst.success)
        throw new HttpError(429, 'Too many requests for this key. Try again in a minute.')
      return pathname === '/mcp'
        ? mcp(request, user, env)
        : json(await checkout(env, user, origin), 201)
    }
    default:
      return json({ error: 'Not found' }, 404)
  }
}

export default {
  async fetch(request: Request, env: Env) {
    try {
      return await route(request, env)
    } catch (error) {
      if (error instanceof HttpError) return json({ error: error.message }, error.status)
      if (error instanceof SyntaxError || error instanceof z.ZodError)
        return json({ error: 'Invalid request' }, 400)
      console.error(error)
      return json({ error: 'Unable to complete request' }, 500)
    }
  },
  async scheduled(_event: unknown, env: Env) {
    await env.DB.prepare('DELETE FROM counters WHERE expires_ms<?').bind(Date.now()).run()
  },
}
