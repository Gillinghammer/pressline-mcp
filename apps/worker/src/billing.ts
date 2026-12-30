import { Webhook } from 'standardwebhooks'
import { z } from 'zod'
import { reached } from './attribution.js'
import { HttpError, json, type Env, type User } from './env.js'
import { bodyLimit, readText } from './limits.js'

// Sandbox and production have separate setting names, so a leftover test value cannot take a live
// role. This also refuses a sandbox value that was pasted into a production setting.
const production = (env: Env) => {
  const { POLAR_LIVE_PRODUCT_ID: product, POLAR_LIVE_WEBHOOK_SECRET: secret } = env
  if (!product || !secret) return null
  if (product === env.POLAR_SANDBOX_PRODUCT_ID || secret === env.POLAR_SANDBOX_WEBHOOK_SECRET)
    return null
  return { product, secret }
}

export const billingEnv = (env: Env) =>
  env.POLAR_ENV === 'production' ? ('production' as const) : ('sandbox' as const)

/**
 * True when the public can subscribe with a real card. A partly configured production mode stays
 * closed instead of taking money it cannot match to a key.
 */
export const selling = (env: Env) =>
  billingEnv(env) === 'production' &&
  !!production(env) &&
  /^https:\/\/(?:buy|api)\.polar\.sh\//.test(env.POLAR_LIVE_CHECKOUT_LINK ?? '')

export const billingStatus = (env: Env) =>
  billingEnv(env) === 'sandbox' ? 'test' : selling(env) ? 'live' : 'misconfigured'

export const billingClosed =
  'Billing opens soon, so hosted keys only build previews for now. Join the waitlist at https://presslinemcp.com/#waitlist, or self-host to send today.'

/** Returns a checkout address for this key, or throws an error that says why there is none. */
export function checkout(env: Env, user: User) {
  if (user.access === 'paid')
    throw new HttpError(409, 'This key already has an active subscription.')
  const operator = user.access === 'operator'
  if (!operator) {
    if (!selling(env)) throw new HttpError(403, billingClosed)
    if (user.billing_env !== 'production' || user.mode !== 'live')
      throw new HttpError(409, 'This key only builds previews. Create a new key to subscribe.')
  }
  // Operator keys always test against the sandbox.
  const link = operator ? env.POLAR_SANDBOX_CHECKOUT_LINK : env.POLAR_LIVE_CHECKOUT_LINK
  if (!link) throw new HttpError(503, 'Checkout not configured')
  // Polar copies reference_id to the subscription, which lets the webhook find this account.
  const url = new URL(link)
  url.searchParams.set('reference_id', user.id)
  return url.href
}

const subscription = z.object({
  timestamp: z.string(),
  data: z.object({
    id: z.string(),
    product_id: z.string(),
    status: z.string(),
    checkout_id: z.string().nullish(),
    customer: z.object({ external_id: z.string().nullish() }).optional(),
    metadata: z
      .object({ user_id: z.string().optional(), reference_id: z.string().optional() })
      .optional(),
  }),
})

function verified(raw: string, request: Request, secret: string): unknown {
  const headers = {
    'webhook-signature': request.headers.get('webhook-signature') ?? '',
    'webhook-timestamp': request.headers.get('webhook-timestamp') ?? '',
    'webhook-id': request.headers.get('webhook-id') ?? '',
  }
  // Polar supports both literal UTF-8 and Standard Webhooks encoded secrets.
  for (const form of [btoa(secret), secret])
    try {
      return new Webhook(form).verify(raw, headers)
    } catch {}
  return undefined
}

/**
 * The secret that signed an event decides its environment, not POLAR_ENV. Closing signups
 * therefore never loses a renewal or cancellation from someone who already paid.
 */
export async function webhook(request: Request, env: Env) {
  const live = production(env)
  const test = env.POLAR_SANDBOX_WEBHOOK_SECRET
  if (!live && !test) return json({ error: 'Webhook not configured' }, 503)
  const raw = await readText(request, bodyLimit.webhook)
  let environment = 'production'
  let product = live?.product
  let payload = live && verified(raw, request, live.secret)
  if (!payload && test) {
    environment = 'sandbox'
    product = env.POLAR_SANDBOX_PRODUCT_ID
    payload = verified(raw, request, test)
  }
  if (!payload) return json({ error: 'Invalid signature' }, 403)
  const { type } = z.object({ type: z.string() }).parse(payload)
  if (!type.startsWith('subscription.')) return json({ ignored: true })
  const { timestamp, data } = subscription.parse(payload)
  // Checkout Links carry our user ID as reference_id. Prefer per-subscription metadata, since
  // one Polar customer (one email) can pay for several Pressline keys.
  const userId = data.metadata?.user_id ?? data.metadata?.reference_id ?? data.customer?.external_id
  if (!userId || data.product_id !== product) return json({ ignored: true })
  const time = Date.parse(timestamp)
  if (!Number.isFinite(time)) return json({ error: 'Invalid timestamp' }, 400)
  // A cancellation scheduled for period end remains active until revocation.
  const active = type !== 'subscription.revoked' && ['active', 'trialing'].includes(data.status)
  // The environment is fixed when the row is created. A sandbox subscription stays a sandbox one.
  const upsert = env.DB.prepare(
    `INSERT INTO subscriptions (id,user_id,active,updated_ms,environment,checkout_id)
    SELECT ?,id,?,?,?,? FROM users WHERE id=?
    ON CONFLICT(id) DO UPDATE SET active=excluded.active, updated_ms=excluded.updated_ms
    WHERE excluded.updated_ms > subscriptions.updated_ms AND excluded.user_id=subscriptions.user_id
    AND excluded.environment=subscriptions.environment`,
  ).bind(data.id, Number(active), time, environment, data.checkout_id ?? null, userId)
  await env.DB.batch(active ? [upsert, reached(env, userId, 'purchase')] : [upsert])
  return json({ received: true })
}

/** Lets the page shown after checkout wait for the webhook. A checkout ID is a random UUID. */
export async function checkoutStatus(env: Env, id: string | null) {
  const { success, data } = z.uuid().safeParse(id)
  if (!success) return json({ error: 'Invalid request' }, 400)
  const row = await env.DB.prepare(
    'SELECT environment FROM subscriptions WHERE checkout_id=? AND active=1',
  )
    .bind(data)
    .first<{ environment: string }>()
  return json({ active: !!row, test: row?.environment === 'sandbox' })
}
