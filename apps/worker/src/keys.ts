import { oauthUser } from './oauth.js'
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
  const token = /^Bearer (\S{1,512})$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!token) return null
  if (!token.startsWith('pl_')) {
    const url = new URL(request.url)
    if (url.pathname !== '/mcp') return null
    const id = await oauthUser(url.origin, token, env)
    return id ? loginUser(env, id) : null
  }
  return userForKey(env, 'k.key_hash=?', await digest(token))
}

export async function scheduledUser(env: Env, userId: string): Promise<User | null> {
  const user = (await userForKey(env, 'k.user_id=?', userId)) ?? (await loginUser(env, userId))
  return user?.access === 'preview' ? null : user
}

const subscription = `EXISTS(SELECT 1 FROM subscriptions s
      WHERE s.user_id=u.id AND s.id GLOB 'sub_*' AND s.active=1 AND s.environment='production')`

async function loginUser(env: Env, id: string): Promise<User | null> {
  const row = await env.DB.prepare(
    `SELECT u.id,u.kindle_email,${subscription} AS subscribed FROM users u WHERE u.id=? AND u.login_email IS NOT NULL`,
  )
    .bind(id)
    .first<{ id: string; kindle_email: string; subscribed: number }>()
  if (!row) return null
  return {
    id: row.id,
    kindle_email: row.kindle_email,
    mode: 'live',
    billing_env: billingEnv(env),
    access: row.subscribed ? 'paid' : 'preview',
  }
}

async function userForKey(
  env: Env,
  predicate: 'k.key_hash=?' | 'k.user_id=?',
  value: string,
): Promise<User | null> {
  const row = await env.DB.prepare(
    `SELECT u.id,u.kindle_email,k.mode,k.billing_env,k.is_operator,
    ${subscription} AS subscribed
    FROM api_keys k JOIN users u ON k.user_id=u.id
    WHERE ${predicate} AND k.revoked_at IS NULL ORDER BY k.is_operator DESC, k.mode='live' DESC, k.billing_env='production' DESC LIMIT 1`,
  )
    .bind(value)
    .first<Omit<User, 'access'> & { is_operator: number; subscribed: number }>()
  if (!row) return null
  const { is_operator, subscribed, ...user } = row
  // Sending needs a key and a subscription that were both created under production billing.
  const paid = user.mode === 'live' && user.billing_env === 'production' && subscribed === 1
  return { ...user, access: is_operator ? 'operator' : paid ? 'paid' : 'preview' }
}
