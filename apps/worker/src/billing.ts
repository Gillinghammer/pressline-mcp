import { Webhook } from 'standardwebhooks'
import { z } from 'zod'
import { json, type Env, type User } from './env.js'

// Sandbox link for the $5/month Hosted product. Swap for the production link at launch.
export const checkoutLink =
  'https://sandbox-api.polar.sh/v1/checkout-links/polar_cl_11Kt6t2nrSSxus0IQvbQHG68k2d8EtODcwQNV1wUMDk/redirect'

export async function checkout(env: Env, user: User, origin: string) {
  if (!env.POLAR_ACCESS_TOKEN || !env.POLAR_PRODUCT_ID) {
    return json({ error: 'Checkout not configured' }, 503)
  }
  const response = await fetch('https://sandbox-api.polar.sh/v1/checkouts/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.POLAR_ACCESS_TOKEN}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      products: [env.POLAR_PRODUCT_ID],
      external_customer_id: user.id,
      metadata: { user_id: user.id },
      success_url: origin + '/?checkout=success',
    }),
    signal: AbortSignal.timeout(10000),
  })
  const session =
    response.ok && z.object({ url: z.url(), id: z.string() }).safeParse(await response.json())
  if (!session || !session.success) return json({ error: 'Sandbox checkout unavailable' }, 502)
  return json(session.data, 201)
}

const subscription = z.object({
  timestamp: z.string(),
  data: z.object({
    id: z.string(),
    product_id: z.string(),
    status: z.string(),
    customer: z.object({ external_id: z.string().nullish() }).optional(),
    metadata: z
      .object({ user_id: z.string().optional(), reference_id: z.string().optional() })
      .optional(),
  }),
})

export async function webhook(request: Request, env: Env) {
  const secret = env.POLAR_WEBHOOK_SECRET
  if (!secret || !env.POLAR_PRODUCT_ID) return json({ error: 'Webhook not configured' }, 503)
  const raw = await request.text()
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
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO subscriptions (id,user_id,active,updated_ms)
      SELECT ?,id,?,? FROM users WHERE id=?
      ON CONFLICT(id) DO UPDATE SET active=excluded.active, updated_ms=excluded.updated_ms
      WHERE excluded.updated_ms > subscriptions.updated_ms AND excluded.user_id=subscriptions.user_id`,
    ).bind(data.id, Number(active), time, userId),
    env.DB.prepare(
      `UPDATE users SET plan=CASE WHEN EXISTS
      (SELECT 1 FROM subscriptions WHERE user_id=? AND active=1)
      THEN 'hosted' ELSE 'free' END WHERE id=?`,
    ).bind(userId, userId),
  ])
  return json({ received: true })
}
