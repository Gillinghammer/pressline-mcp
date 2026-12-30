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
 * cannot be linked to an address or across windows. Returns the counter used, or null at the limit.
 */
export async function take(
  env: Env,
  name: string,
  subject: string,
  limit: number,
  seconds: number,
) {
  if (limit <= 0) return null
  const slot = Math.floor(Date.now() / 1000 / seconds)
  const bucket = name + ':' + (await hash(env, [name, subject, slot].join('|')))
  const row = await env.DB.prepare(
    `INSERT INTO counters(bucket,count,expires_ms) VALUES(?,1,?)
    ON CONFLICT(bucket) DO UPDATE SET count=count+1 WHERE counters.count<?
    RETURNING count`,
  )
    .bind(bucket, (slot + 1) * seconds * 1000, limit)
    .first()
  return row ? bucket : null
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

export type Reservation = [
  name: string,
  subject: string,
  limit: number,
  seconds: number,
  refusal: string,
]

/** The last step of every email: the limit for the whole service. */
export const wholeService = (env: Env): Reservation => [
  'send-all',
  'all',
  dailyTotal(env),
  DAY,
  serviceFull,
]

const recipientLimit = (recipient: string): Reservation => [
  'send-recipient',
  recipient,
  perRecipient,
  DAY,
  recipientFull,
]

export const previewTestLimit = 3

// Claim the lifetime slot atomically, even when two connectors send at once.
export async function reservePreviewTest(env: Env, userId: string, recipient: string) {
  const slot = await env.DB.prepare(
    `UPDATE users SET preview_tests=preview_tests+1
    WHERE id=? AND kindle_email=? AND preview_tests<? RETURNING id`,
  )
    .bind(userId, recipient, previewTestLimit)
    .first()
  if (!slot)
    return 'Free accounts can send up to 3 test books in total. Check your saved address or subscribe to send more.'
  const refused = await reserve(env, [recipientLimit(recipient), wholeService(env)])
  if (refused)
    await env.DB.prepare('UPDATE users SET preview_tests=preview_tests-1 WHERE id=?')
      .bind(userId)
      .run()
  return refused
}

/** Returns a message when a send must be refused. Run it just before handing over the email. */
export function reserveSend(env: Env, userId: string, access: Access, recipient: string) {
  const { sendsPerHour, sendsPerDay, sendsPerMonth } = accountLimits[access]
  return reserve(env, [
    [
      'send-hour',
      userId,
      sendsPerHour,
      HOUR,
      `This key can send ${sendsPerHour} editions an hour. Try again next hour.`,
    ],
    [
      'send-day',
      userId,
      sendsPerDay,
      DAY,
      `This key can send ${sendsPerDay} editions a day. The limit resets at 00:00 UTC.`,
    ],
    [
      'send-month',
      userId,
      sendsPerMonth,
      30 * DAY,
      `This key can send ${sendsPerMonth} editions in 30 days.`,
    ],
    // Counted across accounts, so extra accounts do not buy extra mail to one address.
    recipientLimit(recipient),
    wholeService(env),
  ])
}

/** Takes one unit of every limit, or none. Returns the refusal of the first limit that is full. */
export async function reserve(env: Env, steps: Reservation[]) {
  const taken: string[] = []
  for (const [name, subject, limit, seconds, message] of steps) {
    const bucket = await take(env, name, subject, limit, seconds)
    if (!bucket) {
      // Nothing is sent, so give back what this attempt took.
      for (const used of taken)
        await env.DB.prepare('UPDATE counters SET count=count-1 WHERE bucket=?').bind(used).run()
      return message
    }
    taken.push(bucket)
  }
  return null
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
