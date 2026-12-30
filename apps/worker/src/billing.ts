import { z } from 'zod'
import { reached } from './attribution.js'
import { HttpError, json, type Env, type User } from './env.js'
import { bodyLimit, readText } from './limits.js'

// Preserve D1's original environment names, including for keys issued before Stripe.
export const billingEnv = (env: Env) =>
  env.STRIPE_ENV === 'production' ? ('production' as const) : ('sandbox' as const)

const testPrices = new Set(['price_1UsOF908WrQYH15ODzr1Jt3s', 'price_1UsOF908WrQYH15OJTsZALap'])

function configured(env: Env) {
  const live = billingEnv(env) === 'production'
  const prices = [env.STRIPE_PRICE_MONTHLY, env.STRIPE_PRICE_YEARLY]
  return (
    !!env.STRIPE_WEBHOOK_SECRET &&
    !!env.STRIPE_SECRET_KEY?.startsWith(live ? 'sk_live_' : 'sk_test_') &&
    prices[0] !== prices[1] &&
    prices.every((price) => !!price?.startsWith('price_') && !(live && testPrices.has(price)))
  )
}

export const selling = (env: Env) => billingEnv(env) === 'production' && configured(env)

export const billingStatus = (env: Env) =>
  billingEnv(env) === 'sandbox' ? 'test' : selling(env) ? 'live' : 'misconfigured'

export const billingClosed =
  'Billing opens soon, so hosted keys only build previews for now. Join the waitlist at https://presslinemcp.com/#waitlist, or self-host to send today.'

export const price = '$5 a month or $50 a year'

/** What an account that cannot send yet should do about it. */
export function subscribeStep(env: Env, user: User) {
  if (!selling(env)) return billingClosed
  return user.mode === 'live' && user.billing_env === 'production'
    ? `Sending needs a subscription, ${price}. Tell the reader the price and ask if they want the link. If they do, call start_checkout. If they have already paid, do not give them another link. Payment can take a minute to show, so wait and call check_setup again.`
    : oldKey
}

const oldKey =
  'This key only builds previews. To subscribe, add Pressline to your assistant again without a key and sign in by email. That starts a new account, so save the feeds from list_feeds first and keep the old key if you want its history. The steps are at https://presslinemcp.com/install.'

export const checkoutPlan = z.enum(['month', 'year']).default('month')

async function stripe(env: Env, path: string, body?: URLSearchParams): Promise<unknown> {
  if (!env.STRIPE_SECRET_KEY) throw new HttpError(503, 'Billing not configured')
  const response = await fetch('https://api.stripe.com/v1/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET_KEY },
    body,
    redirect: 'manual',
  })
  if (!response.ok) throw new HttpError(502, 'Stripe request failed. Try again later.')
  return response.json()
}

export async function checkout(env: Env, user: User, plan: z.infer<typeof checkoutPlan>) {
  if (user.access === 'paid')
    throw new HttpError(409, 'This key already has an active subscription.')
  if (user.access === 'operator') {
    if (billingEnv(env) !== 'sandbox' || !configured(env))
      throw new HttpError(503, 'Test checkout not configured')
  } else {
    if (!selling(env)) throw new HttpError(403, billingClosed)
    if (user.billing_env !== 'production' || user.mode !== 'live') throw new HttpError(409, oldKey)
  }
  const site = 'https://presslinemcp.com/'
  const body = new URLSearchParams({
    mode: 'subscription',
    'line_items[0][price]': (plan === 'year' ? env.STRIPE_PRICE_YEARLY : env.STRIPE_PRICE_MONTHLY)!,
    'line_items[0][quantity]': '1',
    client_reference_id: user.id,
    'subscription_data[metadata][user_id]': user.id,
    success_url: site + '?checkout=success&checkout_id={CHECKOUT_SESSION_ID}',
    cancel_url: site,
  })
  const result = await stripe(env, 'checkout/sessions', body)
  return z.object({ url: z.url({ protocol: /^https$/ }) }).parse(result).url
}

// Web Crypto verifies the HMAC in constant time. Accept multiple v1 signatures during rotation.
async function verified(raw: string, header: string, secret: string) {
  const fields = header.split(',').map((field) => field.trim())
  const timestamp = fields.find((field) => /^t=\d+$/.test(field))?.slice(2)
  if (!timestamp || Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp)) > 300) return false
  const text = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    text.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['verify'],
  )
  const message = text.encode(timestamp + '.' + raw)
  for (const field of fields) {
    if (!/^v1=[a-f0-9]{64}$/i.test(field)) continue
    const signature = Uint8Array.from(field.slice(3).match(/../g)!, (hex) => parseInt(hex, 16))
    if (await crypto.subtle.verify('HMAC', key, signature, message)) return true
  }
  return false
}

const subscription = z.object({
  id: z.string().regex(/^sub_\w+$/),
  metadata: z.object({ user_id: z.string().optional() }).nullish(),
  status: z.string(),
  items: z.object({ data: z.array(z.object({ price: z.object({ id: z.string() }) })) }),
})
const reference = z
  .union([z.string(), z.object({ id: z.string() }).transform((value) => value.id)])
  .nullish()
const invoice = z.object({
  subscription: reference,
  parent: z
    .object({ subscription_details: z.object({ subscription: reference }).nullish() })
    .nullish(),
})
const session = z.object({
  id: z.string(),
  mode: z.string(),
  client_reference_id: z.string().nullish(),
  subscription: reference,
})
const ignored = () => json({ ignored: true })

export async function webhook(request: Request, env: Env) {
  const secret = env.STRIPE_WEBHOOK_SECRET
  if (!secret) return json({ error: 'Webhook not configured' }, 503)
  const raw = await readText(request, bodyLimit.webhook)
  if (!(await verified(raw, request.headers.get('Stripe-Signature') ?? '', secret)))
    return json({ error: 'Invalid signature' }, 403)

  const { type, created, livemode, data } = z
    .object({
      type: z.string(),
      created: z.int().nonnegative(),
      livemode: z.boolean(),
      data: z.object({ object: z.unknown() }),
    })
    .parse(JSON.parse(raw))
  const environment = livemode ? 'production' : 'sandbox'
  // A switch back to test mode closes signups. If the live signing secret, API key
  // and prices remain, existing subscriptions still need renewals and cancellations.
  const closed = environment !== billingEnv(env)
  if (closed && !(livemode && env.STRIPE_SECRET_KEY?.startsWith('sk_live_'))) return ignored()

  let checkoutId: string | null = null
  let client: string | null | undefined
  let object = data.object
  // Neither checkout completion nor invoice payment proves current entitlement.
  // Read the actual subscription, including its price, status and user metadata.
  if (
    type === 'checkout.session.completed' ||
    type === 'invoice.paid' ||
    type === 'invoice.payment_failed'
  ) {
    let id
    if (type === 'checkout.session.completed') {
      const value = session.parse(object)
      if (value.mode !== 'subscription' || !value.client_reference_id) return ignored()
      checkoutId = value.id
      client = value.client_reference_id
      id = value.subscription
    } else {
      const value = invoice.parse(object)
      id = value.parent?.subscription_details?.subscription ?? value.subscription
    }
    if (!id || !/^sub_\w+$/.test(id)) return ignored()
    object = await stripe(env, 'subscriptions/' + id)
    const source = z.object({ id: z.string(), livemode: z.boolean() }).parse(object)
    if (source.id !== id || source.livemode !== livemode) return ignored()
  } else if (
    ![
      'customer.subscription.created',
      'customer.subscription.updated',
      'customer.subscription.deleted',
    ].includes(type)
  )
    return ignored()

  const sub = subscription.parse(object)
  // Keep the original owner even when Stripe metadata is edited or removed.
  const existing = await env.DB.prepare(
    'SELECT user_id FROM subscriptions WHERE id=? AND environment=?',
  )
    .bind(sub.id, environment)
    .first<{ user_id: string }>()
  const userId = existing?.user_id ?? sub.metadata?.user_id
  if (!userId || (client && client !== userId)) return ignored()
  const eligible = sub.items.data.some(
    ({ price }) => price.id === env.STRIPE_PRICE_MONTHLY || price.id === env.STRIPE_PRICE_YEARLY,
  )
  const deleted = type === 'customer.subscription.deleted'
  const active = eligible && !deleted && ['active', 'trialing'].includes(sub.status)
  // Unknown prices cannot open a key. A change away from Pressline still revokes an existing one.
  if (!existing && (closed || !eligible)) return ignored()

  // Stripe event times have second precision. Resolve ties in favor of deletion, then
  // retrieved state, then updates over creation. A late checkout may still link its ID.
  const time =
    created * 1000 +
    (deleted
      ? 3
      : type === 'customer.subscription.created'
        ? 0
        : type === 'customer.subscription.updated'
          ? 1
          : 2)
  const upsert = env.DB.prepare(
    `INSERT INTO subscriptions (id,user_id,active,updated_ms,environment,checkout_id)
    SELECT ?,id,?,?,?,? FROM users WHERE id=?
    ON CONFLICT(id) DO UPDATE SET
      active=CASE WHEN excluded.updated_ms >= subscriptions.updated_ms THEN excluded.active ELSE subscriptions.active END,
      updated_ms=max(subscriptions.updated_ms,excluded.updated_ms),
      checkout_id=coalesce(subscriptions.checkout_id,excluded.checkout_id)
    WHERE excluded.user_id=subscriptions.user_id AND excluded.environment=subscriptions.environment`,
  ).bind(sub.id, Number(active), time, environment, checkoutId, userId)
  await env.DB.batch(active ? [upsert, reached(env, userId, 'purchase')] : [upsert])
  return json({ received: true })
}

export async function checkoutStatus(env: Env, id: string | null) {
  if (!id || !/^cs_(test|live)_\w{1,240}$/.test(id)) return json({ error: 'Invalid request' }, 400)
  const row = await env.DB.prepare(
    'SELECT environment FROM subscriptions WHERE checkout_id=? AND active=1',
  )
    .bind(id)
    .first<{ environment: string }>()
  return json({ active: !!row, test: row?.environment === 'sandbox' })
}
