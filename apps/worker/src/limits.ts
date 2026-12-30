import { HttpError, type Access, type Env } from './env.js'

const HOUR = 3600
export const DAY = 86400

/** Request body limits in bytes. Base64 makes a file about a third larger. */
export const bodyLimit = { small: 8_192, webhook: 262_144, preview: 7_000_000, sending: 25_000_000 }

export const accountLimits: Record<
  Access,
  { builds: number; sendsPerHour: number; sendsPerDay: number; sendsPerMonth: number }
> = {
  preview: { builds: 30, sendsPerHour: 0, sendsPerDay: 0, sendsPerMonth: 0 },
  paid: { builds: 200, sendsPerHour: 10, sendsPerDay: 40, sendsPerMonth: 500 },
  operator: { builds: 100, sendsPerHour: 20, sendsPerDay: 20, sendsPerMonth: 200 },
}

export async function hash(env: Env, value: string) {
  if (!env.HASH_SECRET) throw new HttpError(503, 'This deployment is missing HASH_SECRET.')
  const text = new TextEncoder()
  const key = await crypto.subtle.importKey(
    'raw',
    text.encode(env.HASH_SECRET),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  )
  const bytes = new Uint8Array(await crypto.subtle.sign('HMAC', key, text.encode(value)))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

async function window(env: Env, name: string, subject: string, seconds: number) {
  const slot = Math.floor(Date.now() / 1000 / seconds)
  return { slot, bucket: name + ':' + (await hash(env, [name, subject, slot].join('|'))) }
}

/** Reads a counter without using it. */
async function isFull(env: Env, name: string, subject: string, limit: number, seconds: number) {
  const { bucket } = await window(env, name, subject, seconds)
  const row = await env.DB.prepare('SELECT count FROM counters WHERE bucket=?')
    .bind(bucket)
    .first<{ count: number }>()
  return (row?.count ?? 0) >= limit
}

/** One network: an IPv4 address, or the first 64 bits of an IPv6 address. */
export function network(request: Request) {
  const ip = request.headers.get('CF-Connecting-IP') ?? 'unknown'
  if (!ip.includes(':')) return ip
  const [head, tail] = ip.toLowerCase().split('::')
  const left = head ? head.split(':') : []
  const right = tail ? tail.split(':') : []
  const zeros =
    tail === undefined ? [] : Array(Math.max(0, 8 - left.length - right.length)).fill('0')
  return [...left, ...zeros, ...right].slice(0, 4).join(':')
}

/**
 * Takes one unit from a fixed window. The check and the increment are one statement, so parallel
 * requests cannot pass the limit. The subject and window are hashed together, so stored rows
 * cannot be linked to an address or across windows.
 */
export async function take(
  env: Env,
  name: string,
  subject: string,
  limit: number,
  seconds: number,
) {
  if (limit <= 0) return false
  const { slot, bucket } = await window(env, name, subject, seconds)
  const row = await env.DB.prepare(
    `INSERT INTO counters(bucket,count,expires_ms) VALUES(?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE counters.count<?
    RETURNING count`,
  )
    .bind(bucket, (slot + 1) * seconds * 1000, limit)
    .first()
  return row !== null && row !== undefined
}

/** Short burst limit per network and route. */
export async function limitBurst(request: Request, env: Env, name: string) {
  const burst = await env.RATE_IP?.limit({ key: name + '|' + network(request) })
  if (burst && !burst.success) throw new HttpError(429, 'Too many requests. Try again in a minute.')
}

/** Daily limit per network. Take it after validation, so a typo does not use it up. */
export async function limitDaily(request: Request, env: Env, name: string, perDay: number) {
  if (!(await take(env, name, network(request), perDay, DAY)))
    throw new HttpError(429, 'Daily limit reached for your network. Try again tomorrow.')
}

const perRecipient = 40
const recipientFull =
  'This Kindle address has reached its daily limit across all keys. It resets at 00:00 UTC.'
const serviceFull = 'Pressline has reached its sending limit for today. Try again tomorrow.'
const dailyTotal = (env: Env) => {
  const total = Number(env.DAILY_SEND_LIMIT ?? 500)
  return Number.isFinite(total) ? total : 0
}

/** Returns a message when a send must be refused. Run it just before handing over the email. */
export async function reserveSend(env: Env, userId: string, access: Access, recipient: string) {
  const limits = accountLimits[access]
  // Look at the shared limits first, so a refusal there does not use up this account's own.
  if (await isFull(env, 'send-all', 'all', dailyTotal(env), DAY)) return serviceFull
  if (await isFull(env, 'send-recipient', recipient, perRecipient, DAY)) return recipientFull
  if (!(await take(env, 'send-hour', userId, limits.sendsPerHour, HOUR)))
    return `This key can send ${limits.sendsPerHour} editions an hour. Try again next hour.`
  if (!(await take(env, 'send-day', userId, limits.sendsPerDay, DAY)))
    return `This key can send ${limits.sendsPerDay} editions a day. The limit resets at 00:00 UTC.`
  if (!(await take(env, 'send-month', userId, limits.sendsPerMonth, 30 * DAY)))
    return `This key can send ${limits.sendsPerMonth} editions in 30 days.`
  // Counted across accounts, so extra accounts do not buy extra mail to one address.
  if (!(await take(env, 'send-recipient', recipient, perRecipient, DAY))) return recipientFull
  return reserveGlobal(env)
}

export async function reserveGlobal(env: Env) {
  return (await take(env, 'send-all', 'all', dailyTotal(env), DAY)) ? null : serviceFull
}

/** Reads a body without trusting Content-Length, and stops at the limit. */
export async function readText(request: Request, limit: number) {
  const tooLarge = () => new HttpError(413, `Request is larger than ${limit} bytes.`)
  if (Number(request.headers.get('Content-Length')) > limit) throw tooLarge()
  if (!request.body) return ''
  const reader = request.body.getReader()
  const decoder = new TextDecoder()
  let size = 0
  let text = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return text + decoder.decode()
    size += value.length
    if (size > limit) {
      await reader.cancel()
      throw tooLarge()
    }
    text += decoder.decode(value, { stream: true })
  }
}

export async function readJson(request: Request, limit = bodyLimit.small): Promise<unknown> {
  return JSON.parse(await readText(request, limit))
}
