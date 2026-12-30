import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { createHmac } from 'node:crypto'
import { expect } from 'vitest'
import worker from '../src/index.js'
import type { Env } from '../src/env.js'

export function fixture() {
  const db = new DatabaseSync(':memory:')
  const folder = new URL('../migrations/', import.meta.url)
  for (const name of readdirSync(folder).sort())
    db.exec(readFileSync(new URL(name, folder), 'utf8'))
  const env = {
    STRIPE_SECRET_KEY: 'sk_test_fixture',
    STRIPE_WEBHOOK_SECRET: 'fixture-secret',
    STRIPE_PRICE_MONTHLY: 'price_month',
    STRIPE_PRICE_YEARLY: 'price_year',
    HASH_SECRET: 'fixture-hash',
    ADMIN_TOKEN: 'fixture-admin',
    TEST_RECIPIENT_ALLOWLIST: 'inbox@agentmail.to',
    RESEND_FROM_EMAIL: 'mail@example.org',
    RESEND_API_KEY: 'fake',
    DB: {
      prepare(sql: string) {
        const stmt = db.prepare(sql)
        return {
          bind(...values: (string | number | null)[]) {
            return {
              first: () => stmt.get(...values),
              all: () => ({ results: stmt.all(...values) }),
              run: () => stmt.run(...values),
            }
          },
          run: () => stmt.run(),
        }
      },
      batch: async (statements: { all: () => { results: unknown[] } }[]) =>
        statements.map((stmt) => stmt.all()),
    },
  } as unknown as Env
  const request = (path: string, body?: unknown, key = '', headers = {}) =>
    worker.fetch(
      new Request('https://example.com' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: { Authorization: 'Bearer ' + key, ...headers },
        body: JSON.stringify(body),
      }),
      env,
    )
  const issue = async (mode = 'test') => {
    const response = await request('/api/keys', { kindle_email: 'reader@kindle.com', mode })
    expect(response.status).toBe(201)
    return (await response.json()).api_key
  }
  const call = async (key: string, name: string, args = {}) => {
    const res = await request(
      '/mcp',
      { jsonrpc: '2.0', id: 0, method: 'tools/call', params: { name, arguments: args } },
      key,
    )
    const { result } = await res.json()
    return result.isError ? result : JSON.parse(result.content[0].text)
  }
  let events = 0
  const stripe = (
    object: object,
    type = 'customer.subscription.created',
    options: { secret?: string; created?: number; timestamp?: number; livemode?: boolean } = {},
  ) => {
    const timestamp = options.timestamp ?? Math.floor(Date.now() / 1000)
    const event = {
      type,
      created: options.created ?? timestamp + ++events,
      livemode: options.livemode ?? env.STRIPE_ENV === 'production',
      data: { object },
    }
    const signature = createHmac('sha256', options.secret ?? env.STRIPE_WEBHOOK_SECRET!)
      .update(timestamp + '.' + JSON.stringify(event))
      .digest('hex')
    return request('/api/webhooks/stripe', event, '', {
      'Stripe-Signature': 't=' + timestamp + ',v1=' + '0'.repeat(64) + ',v1=' + signature,
    })
  }
  const live = () => {
    env.STRIPE_ENV = 'production'
    env.STRIPE_SECRET_KEY = 'sk_live_fixture'
    env.STRIPE_WEBHOOK_SECRET = 'live-fixture'
    env.STRIPE_PRICE_MONTHLY = 'price_month'
    env.STRIPE_PRICE_YEARLY = 'price_year'
  }
  const lastUser = () => String(db.prepare('SELECT id FROM users ORDER BY rowid DESC').get()?.id)
  // A subscribed key with a verified Kindle, made the way production makes one.
  const paid = async () => {
    live()
    const key = await issue('live')
    const user_id = lastUser()
    await stripe({
      id: 'sub_' + user_id.replaceAll('-', ''),
      items: { data: [{ price: { id: 'price_year' } }] },
      status: 'active',
      metadata: { user_id },
    })
    db.prepare(
      "INSERT INTO recipients(user_id,email,verified_at) VALUES(?,'reader@kindle.com','now')",
    ).run(user_id)
    return key
  }
  const operator = async () => {
    const body = { kindle_email: 'inbox@agentmail.to' }
    const response = await request('/api/admin/operator-keys', body, 'fixture-admin')
    expect(response.status).toBe(201)
    return (await response.json()).api_key
  }
  return { db, env, request, issue, call, stripe, live, paid, operator, lastUser }
}
