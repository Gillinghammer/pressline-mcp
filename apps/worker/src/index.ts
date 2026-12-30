import { z } from 'zod'
import { checkout, checkoutLink, webhook } from './billing.js'
import { json, type Env, type User } from './env.js'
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

async function digest(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

async function createKey(request: Request, env: Env, origin: string) {
  const { kindle_email, mode } = z
    .strictObject({
      kindle_email: kindleEmail,
      mode: z.enum(['test', 'live']).default('live'),
    })
    .parse(await request.json())
  // Never grant access to an existing account by claiming its Kindle address.
  const id = crypto.randomUUID()
  const api_key =
    'pl_' +
    mode +
    '_' +
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
      byte.toString(16).padStart(2, '0'),
    ).join('')
  await env.DB.batch([
    env.DB.prepare('INSERT INTO users(id,kindle_email) VALUES(?,?)').bind(id, kindle_email),
    env.DB.prepare('INSERT INTO api_keys(key_hash,user_id,mode) VALUES(?,?,?)').bind(
      await digest(api_key),
      id,
      mode,
    ),
  ])
  const url = origin + '/mcp'
  // Polar copies reference_id to the subscription, which lets the webhook activate this account.
  const checkout_url = checkoutLink + '?reference_id=' + id
  return json(
    {
      api_key,
      mode,
      kindle_email,
      note: kindleNote(kindle_email, env),
      mcp_url: url,
      sender: sender(env),
      checkout_url,
      setup: hostedSetup(url, api_key),
    },
    201,
  )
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
  switch (route) {
    case 'GET /':
      return landing(origin, sender(env), env.X_PIXEL_ID)
    case 'GET /api/health':
      return json({ ok: true, service: 'pressline-mcp' })
    case 'POST /api/keys':
      return createKey(request, env, origin)
    case 'POST /api/track': {
      const v = visit.parse(await request.json())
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
      const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
      const user =
        token &&
        (await env.DB.prepare(
          `SELECT u.id,u.kindle_email,u.plan,k.mode
        FROM api_keys k JOIN users u ON k.user_id=u.id
        WHERE k.key_hash=? AND k.revoked_at IS NULL`,
        )
          .bind(await digest(token))
          .first<User>())
      if (!user)
        return Response.json(
          { error: 'Unauthorized' },
          { status: 401, headers: { 'WWW-Authenticate': 'Bearer' } },
        )
      return pathname === '/mcp' ? mcp(request, user, env) : checkout(env, user, origin)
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
      if (error instanceof SyntaxError || error instanceof z.ZodError)
        return json({ error: 'Invalid request' }, 400)
      console.error(error)
      return json({ error: 'Unable to complete request' }, 500)
    }
  },
}
