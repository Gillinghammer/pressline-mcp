import { Webhook } from 'standardwebhooks'
import { z } from 'zod'
import { reached } from './attribution.js'
import { HttpError, json, type Env, type User } from './env.js'
import { bodyLimit, readText } from './limits.js'

// The Polar Sandbox product. Production mode refuses it, so test payments never count as real.
const sandboxProduct = 'fd39e099-51a9-4a9b-b9f5-e89e99440aa3'

export const billingEnv = (env: Env) =>
  env.POLAR_ENV === 'production' ? ('production' as const) : ('sandbox' as const)

const productionProduct = (env: Env) =>
  billingEnv(env) === 'production' &&
  !!env.POLAR_PRODUCT_ID &&
  env.POLAR_PRODUCT_ID !== sandboxProduct

const productionLink = (env: Env) =>
  /^https:\/\/(?:buy|api)\.polar\.sh\//.test(env.POLAR_CHECKOUT_LINK ?? '')

/**
 * True when the public can subscribe with a real card. A partly configured production mode stays
 * closed instead of taking money it cannot match to a key.
 */
export const selling = (env: Env) =>
  productionProduct(env) &&
  !!env.POLAR_WEBHOOK_SECRET &&
  (!!env.POLAR_ACCESS_TOKEN || productionLink(env))

export const billingStatus = (env: Env) =>
  billingEnv(env) === 'sandbox' ? 'test' : selling(env) ? 'live' : 'misconfigured'

export const billingClosed =
  'Billing opens soon, so hosted keys only build previews for now. Join the waitlist at https://presslinemcp.com/#waitlist, or self-host to send today.'

/** Returns a checkout address for this key, or throws an error that says why there is none. */
export async function checkout(
  env: Env,
  user: User,
  origin: string,
): Promise<{ url: string; id?: string }> {
  if (user.access === 'paid')
    throw new HttpError(409, 'This key already has an active subscription.')
  if (user.access !== 'operator') {
    if (!selling(env)) throw new HttpError(403, billingClosed)
    if (user.billing_env !== 'production' || user.mode !== 'live')
      throw new HttpError(409, 'This key only builds previews. Create a new key to subscribe.')
  }
  if (!env.POLAR_ACCESS_TOKEN) {
    if (!env.POLAR_CHECKOUT_LINK) throw new HttpError(503, 'Checkout not configured')
    // Polar copies reference_id to the subscription, which lets the webhook find this account.
    const url = new URL(env.POLAR_CHECKOUT_LINK)
    url.searchParams.set('reference_id', user.id)
    return { url: url.href }
  }
  if (!env.POLAR_PRODUCT_ID) throw new HttpError(503, 'Checkout not configured')
  const api =
    billingEnv(env) === 'production' ? 'https://api.polar.sh' : 'https://sandbox-api.polar.sh'
  const response = await fetch(api + '/v1/checkouts/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.POLAR_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      products: [env.POLAR_PRODUCT_ID],
      metadata: { user_id: user.id },
      success_url: origin + '/?checkout=success&checkout_id={CHECKOUT_ID}',
    }),
    signal: AbortSignal.timeout(10000),
  })
  const session =
    response.ok && z.object({ url: z.url(), id: z.string() }).safeParse(await response.json())
  if (!session || !session.success) throw new HttpError(502, 'Checkout unavailable')
  return session.data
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

export async function webhook(request: Request, env: Env) {
  const secret = env.POLAR_WEBHOOK_SECRET
  const environment = billingEnv(env)
  if (!secret || !env.POLAR_PRODUCT_ID || (environment === 'production' && !productionProduct(env)))
    return json({ error: 'Webhook not configured' }, 503)
  const raw = await readText(request, bodyLimit.webhook)
  const headers = {
    'webhook-signature': request.headers.get('webhook-signature') ?? '',
    'webhook-timestamp': request.headers.get('webhook-timestamp') ?? '',
    'webhook-id': request.headers.get('webhook-id') ?? '',
  }
  // Polar supports both literal UTF-8 and Standard Webhooks encoded secrets.
  let payload: unknown
  try {
    payload = new Webhook(btoa(secret)).verify(raw, headers)
  } catch {
    try {
      payload = new Webhook(secret).verify(raw, headers)
    } catch {
      return json({ error: 'Invalid signature' }, 403)
    }
  }
  const { type } = z.object({ type: z.string() }).parse(payload)
  if (!type.startsWith('subscription.')) return json({ ignored: true })
  const { timestamp, data } = subscription.parse(payload)
  // Checkout Links carry our user ID as reference_id. Prefer per-subscription metadata, since
  // one Polar customer (one email) can pay for several Pressline keys.
  const userId = data.metadata?.user_id ?? data.metadata?.reference_id ?? data.customer?.external_id
  if (!userId || data.product_id !== env.POLAR_PRODUCT_ID) return json({ ignored: true })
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
