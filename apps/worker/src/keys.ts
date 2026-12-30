import { billingEnv } from './billing.js'
import { reached } from './attribution.js'
import type { Env, User } from './env.js'

export async function digest(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token))
  return btoa(String.fromCharCode(...new Uint8Array(bytes)))
}

export async function insertKey(
  env: Env,
  options: {
    kindle_email: string
    mode: 'live' | 'test'
    operator?: boolean
    visit_id?: string | null
  },
) {
  // Never grant access to an existing account by claiming its Kindle address.
  const id = crypto.randomUUID()
  const random = Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('')
  const api_key = 'pl_' + options.mode + '_' + random
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO users(id,kindle_email,visit_id)
      VALUES(?,?,(SELECT visit_id FROM utm_visits WHERE visit_id=?))`,
    ).bind(id, options.kindle_email, options.visit_id ?? null),
    env.DB.prepare(
      'INSERT INTO api_keys(key_hash,user_id,mode,billing_env,is_operator) VALUES(?,?,?,?,?)',
    ).bind(await digest(api_key), id, options.mode, billingEnv(env), Number(!!options.operator)),
    reached(env, id, 'signup'),
  ])
  return { id, api_key }
}

export async function findUser(request: Request, env: Env): Promise<User | null> {
  const token = /^Bearer (pl_\S{1,200})$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!token) return null
  const row = await env.DB.prepare(
    `SELECT u.id,u.kindle_email,k.mode,k.billing_env,k.is_operator,
    EXISTS(SELECT 1 FROM subscriptions s
      WHERE s.user_id=u.id AND s.active=1 AND s.environment='production') AS subscribed
    FROM api_keys k JOIN users u ON k.user_id=u.id
    WHERE k.key_hash=? AND k.revoked_at IS NULL`,
  )
    .bind(await digest(token))
    .first<Omit<User, 'access'> & { is_operator: number; subscribed: number }>()
  if (!row) return null
  const { is_operator, subscribed, ...user } = row
  // Sending needs a key and a subscription that were both created under production billing.
  const paid = user.mode === 'live' && user.billing_env === 'production' && subscribed === 1
  return { ...user, access: is_operator ? 'operator' : paid ? 'paid' : 'preview' }
}
