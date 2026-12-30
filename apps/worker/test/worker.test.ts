import { readdirSync, readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Webhook } from 'standardwebhooks'
import { afterEach, expect, it, vi } from 'vitest'
import worker from '../src/index.js'
import type { Env } from '../src/env.js'
import { buildSpecimen } from '../../../scripts/build-specimen.mjs'

function fixture() {
  const db = new DatabaseSync(':memory:')
  const folder = new URL('../migrations/', import.meta.url)
  for (const name of readdirSync(folder).sort())
    db.exec(readFileSync(new URL(name, folder), 'utf8'))
  const env = {
    POLAR_SANDBOX_WEBHOOK_SECRET: 'fixture-secret',
    POLAR_SANDBOX_PRODUCT_ID: 'hosted',
    POLAR_SANDBOX_CHECKOUT_LINK: 'https://sandbox-api.polar.sh/link',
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
  const polar = (
    data: object,
    type = 'subscription.active',
    secret = env.POLAR_LIVE_WEBHOOK_SECRET ?? 'fixture-secret',
  ) => {
    const now = new Date()
    const id = 'event-' + ++events
    const event = { type, timestamp: new Date(now.getTime() + events).toISOString(), data }
    return request('/api/webhooks/polar', event, '', {
      'webhook-id': id,
      'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
      'webhook-signature': new Webhook(btoa(secret)).sign(id, now, JSON.stringify(event)),
    })
  }
  const live = () => {
    env.POLAR_ENV = 'production'
    env.POLAR_LIVE_PRODUCT_ID = 'real-product'
    env.POLAR_LIVE_WEBHOOK_SECRET = 'real-secret'
    env.POLAR_LIVE_CHECKOUT_LINK = 'https://buy.polar.sh/polar_cl_x'
  }
  const lastUser = () => String(db.prepare('SELECT id FROM users ORDER BY rowid DESC').get()?.id)
  // A subscribed key with a verified Kindle, made the way production makes one.
  const paid = async () => {
    live()
    const key = await issue('live')
    const user_id = lastUser()
    await polar({
      id: 'sub-' + user_id,
      product_id: 'real-product',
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
  return { db, env, request, issue, call, polar, live, paid, operator, lastUser }
}

const pdf = { filename: 'read.pdf', base64_content: btoa('%PDF-test') }
const mail = () => vi.fn<NonNullable<Env['EMAIL']>['send']>(async () => ({ messageId: 'cf-1' }))

afterEach(() => vi.unstubAllGlobals())

it('authenticates MCP requests, advertises hosted tool schemas, and isolates history by key', async () => {
  const { db, issue, request, call } = fixture()
  expect((await request('/mcp')).status).toBe(401)
  expect((await request('/api/keys', { kindle_email: 'not-an-address' })).status).toBe(400)
  const key = await issue()
  expect(key).toMatch(/^pl_test_/)
  expect(db.prepare('SELECT key_hash FROM api_keys').get()?.key_hash).not.toEqual(key)
  expect((await request('/mcp', undefined, key)).headers.get('Content-Type')).toBe(
    'text/event-stream',
  )
  expect(
    (await request('/mcp', { jsonrpc: '2.0', method: 'notifications/initialized' }, key)).status,
  ).toBe(202)
  const tools = (
    await (await request('/mcp', { jsonrpc: '2.0', id: 0, method: 'tools/list' }, key)).json()
  ).result.tools
  expect(tools).toHaveLength(6)
  expect(JSON.stringify(tools)).not.toMatch(/file_path|save_path/)
  expect(
    await call(key, 'send_article', { title: 'Story', content: '## A section' }),
  ).toMatchObject({ provider: 'dry_run', filename: 'Story.epub' })
  expect(
    await call(key, 'send_file', { filename: 'x.pdf', file_path: '/etc/passwd' }),
  ).toMatchObject({ isError: true })
  expect(await call(key, 'list_recent_sends')).toHaveLength(1)
  expect(await call(await issue(), 'list_recent_sends')).toHaveLength(0)
  expect(await call(key, 'configure')).toMatchObject({ kindle_email: 'reader@kindle.com' })
  db.close()
})

it('never lets a test payment send email, for new or existing keys, before or after the flip', async () => {
  const { db, env, request, issue, call, polar, live, lastUser } = fixture()
  const send = mail()
  env.EMAIL = { send }
  const created = await request('/api/keys', { kindle_email: 'reader@kindle.com', mode: 'live' })
  const issued = await created.json()
  expect(issued).toMatchObject({ mode: 'test', billing: 'opens_soon' })
  expect(issued).not.toHaveProperty('checkout_url')
  const fresh = issued.api_key
  const freshUser = lastUser()
  // A key from before migration 0003: live, marked hosted by hand, with the column defaults.
  const old = await issue()
  const oldUser = lastUser()
  db.prepare("UPDATE users SET plan='hosted' WHERE id=?").run(oldUser)
  db.prepare("UPDATE api_keys SET mode='live' WHERE user_id=?").run(oldUser)
  for (const user_id of [freshUser, oldUser]) {
    const data = {
      id: 's-' + user_id,
      product_id: 'hosted',
      status: 'active',
      metadata: { user_id },
    }
    expect((await polar(data)).status).toBe(200)
  }
  expect(
    db.prepare("SELECT count(*) n FROM subscriptions WHERE environment='sandbox'").get()?.n,
  ).toBe(2)
  const refused = async () => {
    expect((await call(old, 'send_file', pdf)).isError).toBe(true)
    expect(await call(fresh, 'send_file', pdf)).toMatchObject({
      provider: 'dry_run',
      note: expect.stringContaining('Nothing was emailed'),
    })
    for (const key of [old, fresh]) {
      expect(await call(key, 'configure')).toMatchObject({ access: 'preview' })
      expect((await call(key, 'configure', { send_verification_code: true })).isError).toBe(true)
      expect([403, 409]).toContain((await request('/api/checkout', {}, key)).status)
    }
  }
  await refused()
  expect((await call(old, 'send_file', pdf)).content[0].text).toContain('Billing opens soon')
  live()
  await refused()
  // Even a real subscription event for the account cannot turn a sandbox key into a paid one.
  for (const user_id of [freshUser, oldUser])
    await polar({
      id: 'real-' + user_id,
      product_id: 'real-product',
      status: 'active',
      metadata: { user_id },
    })
  await refused()
  expect(send).not.toHaveBeenCalled()
  db.close()
})

it('opens real billing from configuration alone and refuses sandbox settings', async () => {
  const { db, env, request, issue, call, polar, live } = fixture()
  const billing = async () => (await (await request('/api/health')).json()).billing
  expect(await billing()).toBe('test')
  env.POLAR_ENV = 'production'
  expect(await billing()).toBe('misconfigured')
  live()
  expect(await billing()).toBe('live')
  // Any sandbox value in a production setting keeps billing closed.
  env.POLAR_LIVE_PRODUCT_ID = env.POLAR_SANDBOX_PRODUCT_ID
  expect(await billing()).toBe('misconfigured')
  live()
  // Settings from before the split are ignored.
  Object.assign(env, { POLAR_PRODUCT_ID: 'hosted', POLAR_WEBHOOK_SECRET: 'fixture-secret' })
  expect(await billing()).toBe('live')
  env.POLAR_LIVE_WEBHOOK_SECRET = env.POLAR_SANDBOX_WEBHOOK_SECRET
  expect(await billing()).toBe('misconfigured')
  live()
  env.POLAR_LIVE_CHECKOUT_LINK = 'https://sandbox-api.polar.sh/v1/checkout-links/x/redirect'
  expect(await billing()).toBe('misconfigured')
  expect(await (await request('/')).text()).toContain('id="waitlist"')
  env.POLAR_LIVE_CHECKOUT_LINK = 'https://buy.polar.sh/polar_cl_x'
  expect(await billing()).toBe('live')
  const page = await (await request('/')).text()
  expect(page).not.toContain('id="waitlist"')
  expect(page).toContain('Create a key to subscribe')
  const key = await issue('live')
  expect(key).toMatch(/^pl_live_/)
  const { url } = await (await request('/api/checkout', {}, key)).json()
  expect(url).toMatch(/^https:\/\/buy\.polar\.sh\/polar_cl_x\?reference_id=/)
  expect((await request('/api/checkout', {}, await issue('test'))).status).toBe(409)
  expect(await call(key, 'configure', { start_checkout: true })).toMatchObject({
    checkout_url: url,
  })
  delete env.HASH_SECRET
  expect((await request('/api/health')).status).toBe(503)
  db.close()
})

it('links checkout to the authenticated user and rejects forged or stale subscription changes', async () => {
  const { db, live, issue, request, call, lastUser } = fixture()
  live()
  const key = await issue('live')
  const user = lastUser()
  const { url } = await (await request('/api/checkout', {}, key)).json()
  expect(new URL(url).searchParams.get('reference_id')).toBe(user)
  const send = async (status: string, time: number, secret = 'real-secret') => {
    const data = {
      type: 'subscription.updated',
      timestamp: new Date(time).toISOString(),
      data: {
        id: 'subscription',
        product_id: 'real-product',
        metadata: { reference_id: user },
        status,
      },
    }
    const now = new Date()
    return request('/api/webhooks/polar', data, '', {
      'webhook-id': 'id-' + time,
      'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
      'webhook-signature': new Webhook(btoa(secret)).sign('id-' + time, now, JSON.stringify(data)),
    })
  }
  expect((await send('active', 1, 'wrong')).status).toBe(403)
  expect((await send('active', 2)).status).toBe(200)
  expect(await call(key, 'configure')).toMatchObject({ access: 'paid' })
  expect((await request('/api/checkout', {}, key)).status).toBe(409)
  expect((await send('canceled', 3)).status).toBe(200)
  expect((await send('active', 2)).status).toBe(200)
  expect(await call(key, 'configure')).toMatchObject({ access: 'preview' })
  db.close()
})

it('keeps paid subscriptions right while signups are closed and never trusts a sandbox signature', async () => {
  const { db, env, call, issue, live, polar, lastUser } = fixture()
  live()
  const key = await issue('live')
  const user_id = lastUser()
  const event = { product_id: 'real-product', metadata: { user_id } }
  const access = async () => (await call(key, 'configure')).access
  // A production product ID signed with the sandbox secret is still a sandbox event.
  const forged = { ...event, id: 'forged', status: 'active' }
  await polar(forged, 'subscription.active', 'fixture-secret')
  await polar({ ...forged, product_id: 'hosted' }, 'subscription.active', 'fixture-secret')
  expect(await access()).toBe('preview')
  env.POLAR_ENV = 'sandbox'
  await polar({ ...event, id: 'paid', status: 'active' })
  expect(await access()).toBe('paid')
  await polar({ ...event, id: 'paid', status: 'canceled' }, 'subscription.revoked')
  expect(await access()).toBe('preview')
  db.close()
})

it('gives back the allowance when a shared limit refuses a send', async () => {
  const { db, env, call, paid } = fixture()
  env.EMAIL = { send: mail() }
  env.DAILY_SEND_LIMIT = '1'
  const keys = [await paid(), await paid()]
  const results = await Promise.all(keys.map((key) => call(key, 'send_file', pdf)))
  expect(results.filter((r) => r.isError)).toHaveLength(1)
  const used = db
    .prepare("SELECT sum(count) n FROM counters WHERE bucket LIKE 'send-month:%'")
    .get()
  expect(used?.n).toBe(1)
  // A refused verification email does not use up the account's three either.
  const [key] = keys
  await call(key, 'configure', { kindle_email: 'other@kindle.com' })
  for (let i = 0; i < 4; i++) {
    const refused = await call(key, 'configure', { send_verification_code: true })
    expect(refused.content[0].text).toContain('for today')
  }
  env.DAILY_SEND_LIMIT = '9'
  expect(await call(key, 'configure', { send_verification_code: true })).toHaveProperty(
    'verification',
  )
  db.close()
})

it('makes a paid key confirm its Kindle before the first send', async () => {
  const { db, env, call, paid } = fixture()
  const send = mail()
  env.EMAIL = { send }
  const key = await paid()
  await call(key, 'configure', { kindle_email: 'new@kindle.com' })
  expect((await call(key, 'send_file', pdf)).content[0].text).toContain('send_verification_code')
  expect(send).not.toHaveBeenCalled()
  expect(await call(key, 'configure', { send_verification_code: true })).toMatchObject({
    kindle_verified: false,
    verification: expect.stringContaining('new@kindle.com'),
  })
  const code = /\d{6}/.exec(send.mock.lastCall![0].subject)![0]
  expect(JSON.stringify(db.prepare('SELECT * FROM recipients').all())).not.toContain(code)
  const wrong = code === '000000' ? '000001' : '000000'
  for (let i = 0; i < 5; i++)
    expect((await call(key, 'configure', { verification_code: wrong })).isError).toBe(true)
  // Five wrong tries retire the code, so even the right one fails.
  expect((await call(key, 'configure', { verification_code: code })).isError).toBe(true)
  await call(key, 'configure', { send_verification_code: true })
  const next = /\d{6}/.exec(send.mock.lastCall![0].subject)![0]
  expect(await call(key, 'configure', { verification_code: next })).toMatchObject({
    kindle_verified: true,
    sending: 'ready',
  })
  expect(await call(key, 'send_file', pdf)).toMatchObject({ provider: 'cloudflare' })
  // Codes are limited per key, and a non-Kindle address can never be sent one.
  await call(key, 'configure', { kindle_email: 'third@kindle.com', send_verification_code: true })
  const limited = await call(key, 'configure', { send_verification_code: true })
  expect(limited.content[0].text).toContain('3 verification emails')
  const sent = send.mock.calls.length
  const other = { kindle_email: 'someone@gmail.com', send_verification_code: true }
  expect((await call(key, 'configure', other)).isError).toBe(true)
  expect(send).toHaveBeenCalledTimes(sent)
  db.close()
})

it('limits sends per key, per recipient across accounts and for the whole service', async () => {
  const { db, env, call, paid, operator } = fixture()
  const send = mail()
  env.EMAIL = { send }
  const key = await paid()
  const results = await Promise.all(Array.from({ length: 14 }, () => call(key, 'send_file', pdf)))
  expect(results.filter((r) => r.provider === 'cloudflare')).toHaveLength(10)
  expect(results.find((r) => r.isError).content[0].text).toContain('10 editions an hour')
  // Four paid accounts reach the shared limit of 40 for one address. The fifth gets nothing.
  for (let i = 0; i < 3; i++) {
    const another = await paid()
    for (let n = 0; n < 10; n++) await call(another, 'send_file', pdf)
  }
  expect(send).toHaveBeenCalledTimes(40)
  expect((await call(await paid(), 'send_file', pdf)).content[0].text).toContain('across all keys')
  env.DAILY_SEND_LIMIT = '0'
  expect((await call(await operator(), 'send_file', pdf)).content[0].text).toContain('for today')
  expect(send).toHaveBeenCalledTimes(40)
  db.close()
})

it('limits previews per key and network, key creation, and request size', async () => {
  const { db, env, request, call, issue } = fixture()
  const keys = [await issue(), await issue(), await issue()]
  const counts = []
  for (const key of keys) {
    let built = 0
    for (let i = 0; i < 32; i++) built += (await call(key, 'send_file', pdf)).isError ? 0 : 1
    counts.push(built)
  }
  expect(counts).toEqual([30, 30, 0])
  expect((await request('/api/keys', { kindle_email: 'me@kindle' })).status).toBe(400)
  for (let i = 0; i < 7; i++) await issue()
  const blocked = await request('/api/keys', { kindle_email: 'reader@kindle.com' })
  expect(blocked.status).toBe(429)
  const elsewhere = { 'CF-Connecting-IP': '2001:db8::1' }
  expect((await request('/api/keys', { kindle_email: 'a@kindle.com' }, '', elsewhere)).status).toBe(
    201,
  )
  expect(JSON.stringify(db.prepare('SELECT * FROM counters').all())).not.toContain('2001')
  const large = { kindle_email: 'a@kindle.com', mode: 'x'.repeat(9000) }
  expect((await request('/api/keys', large, '', elsewhere)).status).toBe(413)
  expect((await request('/mcp', { data: 'x'.repeat(7_000_001) }, keys[0])).status).toBe(413)
  env.RATE_KEY = { limit: async () => ({ success: false }) }
  expect((await request('/mcp', {}, keys[0])).status).toBe(429)
  db.close()
})

it('keeps operator keys private and limited to test inboxes', async () => {
  const { db, env, request, call, operator, issue } = fixture()
  const send = mail()
  env.EMAIL = { send }
  const body = { kindle_email: 'inbox@agentmail.to' }
  for (const token of ['', 'wrong'])
    expect((await request('/api/admin/operator-keys', body, token)).status).toBe(404)
  const stranger = { kindle_email: 'reader@kindle.com' }
  expect((await request('/api/admin/operator-keys', stranger, 'fixture-admin')).status).toBe(400)
  const key = await operator()
  const { url } = await (await request('/api/checkout', {}, key)).json()
  expect(url).toContain('https://sandbox-api.polar.sh/link?reference_id=')
  expect(await call(key, 'send_file', pdf)).toMatchObject({ provider: 'cloudflare' })
  expect(send.mock.lastCall![0].to).toBe('inbox@agentmail.to')
  await call(key, 'configure', { kindle_email: 'reader@kindle.com' })
  expect((await call(key, 'send_file', pdf)).isError).toBe(true)
  expect((await call(key, 'configure', { send_verification_code: true })).isError).toBe(true)
  // Public keys cannot reach the test inbox.
  const preview = await issue('live')
  await call(preview, 'configure', body)
  expect(await call(preview, 'send_file', pdf)).toMatchObject({ provider: 'dry_run' })
  expect(send).toHaveBeenCalledTimes(1)
  delete env.ADMIN_TOKEN
  expect((await request('/api/admin/operator-keys', body, 'undefined')).status).toBe(404)
  db.close()
})

it('collects the waitlist without revealing who is on it, and purges old counters', async () => {
  const { db, env, request } = fixture()
  const join = async (email: string) => {
    const response = await request('/api/waitlist', { email })
    return [response.status, await response.text()]
  }
  expect(await join('Reader@example.org')).toEqual(await join('reader@example.org'))
  expect((await join('nope'))[0]).toBe(400)
  expect(db.prepare('SELECT count(*) n FROM waitlist').get()?.n).toBe(1)
  db.exec("INSERT INTO counters VALUES('old',1,5)")
  await worker.scheduled(null, env)
  expect(db.prepare("SELECT count(*) n FROM counters WHERE bucket='old'").get()?.n).toBe(0)
  expect(db.prepare('SELECT count(*) n FROM counters').get()?.n).toBeGreaterThan(0)
  db.close()
})

it('negotiates MCP over JSON, tracks visits and previews all document types', async () => {
  const { db, issue, request, call } = fixture()
  const key = await issue()
  for (const method of ['initialize', 'ping']) {
    const response = await request(
      '/mcp',
      { jsonrpc: '2.0', id: 'r1', method, params: { protocolVersion: '2025-06-18' } },
      key,
    )
    const rpc = await response.json()
    expect(rpc.id).toBe('r1')
    if (method === 'initialize') expect(rpc.result.protocolVersion).toBe('2025-06-18')
    else expect(rpc.result).toEqual({})
  }
  expect((await request('/api/track', { utm_medium: 'test', ref: 'hn' })).status).toBe(200)
  expect({ ...db.prepare('SELECT utm_medium,ref FROM utm_visits').get() }).toEqual({
    utm_medium: 'test',
    ref: 'hn',
  })
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(
          '<html><head><title>Essay</title></head><body><article><p>Brief article.</p></article></body></html>',
        ),
    ),
  )
  expect(await call(key, 'send_url', { url: 'https://example.org/blog' })).toMatchObject({
    provider: 'dry_run',
  })
  expect(
    await call(key, 'send_digest', {
      title: 'Digest',
      items: [
        { title: 'One', content: 'A' },
        { title: 'Two', content: 'B' },
      ],
    }),
  ).toMatchObject({ filename: 'Digest.epub' })
  expect(
    await call(key, 'send_file', { filename: 'doc.pdf', base64_content: btoa('%PDF-test') }),
  ).toMatchObject({ filename: 'doc.pdf' })
  db.close()
})

it('links a campaign visit to the key, checkout, purchase and first send', async () => {
  const { db, env, request, call, polar, live, operator, lastUser } = fixture()
  env.EMAIL = { send: mail() }
  const visit = async (campaign: string, twclid?: string) => {
    const tags = { utm_source: 'x', utm_campaign: campaign, twclid }
    return (await (await request('/api/track', tags)).json()).visit_id
  }
  const create = async (visit_id?: string) =>
    (await (await request('/api/keys', { kindle_email: 'reader@kindle.com', visit_id })).json())
      .api_key
  const spring = await visit('spring', 'click-1')
  await visit('spring')
  await request('/api/waitlist', { email: 'a@example.org', visit_id: spring })
  // A test payment on a key from the same campaign is not a purchase.
  await create(spring)
  const pay = (id: string, product_id: string) => {
    const checkout_id = '7b0f6f6e-3f5c-4a53-9f0a-1c2d3e4f5a6b'
    const data = {
      id,
      product_id,
      status: 'active',
      checkout_id,
      metadata: { user_id: lastUser() },
    }
    return polar(data)
  }
  await pay('sandbox-sub', 'hosted')
  const status = '/api/checkout/status?checkout_id=7b0f6f6e-3f5c-4a53-9f0a-1c2d3e4f5a6b'
  expect(await (await request(status)).json()).toEqual({ active: true, test: true })
  expect((await request('/api/checkout/status?checkout_id=x')).status).toBe(400)
  live()
  const key = await create(spring)
  await request('/api/checkout', {}, key)
  await pay('real-sub', 'real-product')
  await pay('real-sub', 'real-product')
  db.prepare(
    "INSERT INTO recipients(user_id,email,verified_at) VALUES(?,'reader@kindle.com','now')",
  ).run(lastUser())
  await call(key, 'send_file', { ...pdf, dry_run: true })
  expect(db.prepare("SELECT count(*) n FROM conversions WHERE kind='first_send'").get()?.n).toBe(0)
  await call(key, 'send_file', pdf)
  await call(key, 'send_file', pdf)
  await create()
  await create('00000000-0000-4000-8000-000000000000')
  await call(await operator(), 'send_file', pdf)
  await visit('test-run')
  const read = async (query = '') =>
    (await (await request('/api/admin/attribution' + query, undefined, 'fixture-admin')).json())
      .campaigns
  const none = { visits: 0, x_clicks: 0, waitlist: 0, checkouts: 0, purchases: 0, first_sends: 0 }
  expect(await read()).toEqual([
    {
      utm_campaign: 'spring',
      visits: 2,
      x_clicks: 1,
      waitlist: 1,
      signups: 2,
      checkouts: 1,
      purchases: 1,
      first_sends: 1,
    },
    { utm_campaign: '(no tagged visit)', ...none, signups: 2 },
  ])
  expect(await read('?tests=1')).toEqual(
    expect.arrayContaining([
      expect.objectContaining({ utm_campaign: 'spring', purchases: 2 }),
      expect.objectContaining({ utm_campaign: 'test-run', visits: 1 }),
      expect.objectContaining({ utm_campaign: '(no tagged visit)', signups: 3, first_sends: 1 }),
    ]),
  )
  expect((await request('/api/admin/attribution')).status).toBe(404)
  db.close()
})

it('publishes privacy and terms pages that match the billing state', async () => {
  const { db, request, live } = fixture()
  const home = await (await request('/')).text()
  for (const path of ['/privacy', '/terms']) {
    expect(home).toContain(`href="${path}"`)
    const response = await request(path)
    expect(response.status).toBe(200)
    const page = await response.text()
    expect(page).toContain('mailto:hello@presslinemcp.com')
    expect(page).toContain('Colin Gillingham')
    expect(page).not.toMatch(/\u2014|undefined|gmail/)
    expect(response.headers.get('Content-Security-Policy')).not.toContain('ads-twitter')
  }
  expect(await (await request('/terms')).text()).toContain('Billing is not open yet')
  live()
  expect(await (await request('/terms')).text()).not.toContain('Billing is not open yet')
  db.close()
})

it('gives every public page a link preview with a real image', async () => {
  const { db, env, request } = fixture()
  const image = 'https://presslinemcp.com/og.png'
  const titles = new Set<string>()
  for (const path of ['/', '/privacy', '/terms']) {
    const page = await (await request(path)).text()
    const tags = [...page.matchAll(/<meta (?:name|property)="([^"]+)" content="([^"]*)">/g)]
    const meta = Object.fromEntries(tags.map(([, name, content]) => [name, content]))
    // A repeated tag would leave the choice to each reader.
    expect(Object.keys(meta)).toHaveLength(tags.length)
    const title = /<title>(.*?)<\/title>/.exec(page)![1]
    titles.add(title)
    expect(meta).toMatchObject({
      'og:type': 'website',
      'og:site_name': 'Pressline',
      'og:url': 'https://presslinemcp.com' + path,
      'og:title': title,
      'og:description': meta.description,
      'og:image': image,
      'og:image:width': '1200',
      'og:image:height': '630',
      'twitter:card': 'summary_large_image',
      'twitter:title': title,
      'twitter:description': meta.description,
      'twitter:image': image,
    })
    expect(meta.description).toBeTruthy()
    expect(meta['og:image:alt']).toBeTruthy()
    expect(meta['twitter:image:alt']).toBe(meta['og:image:alt'])
  }
  expect(titles.size).toBe(3)
  env.X_PIXEL_ID = 'abc12'
  expect(await (await request('/x-pixel')).text()).not.toMatch(/og:|twitter:/)
  const png = readFileSync(new URL('../public' + new URL(image).pathname, import.meta.url))
  expect(png.toString('latin1', 1, 4)).toBe('PNG')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
  db.close()
})

it('serves the landing page with a nonce policy and loads the X tag only when configured', async () => {
  const { db, env, request } = fixture()
  const response = await request('/')
  const page = await response.text()
  const policy = response.headers.get('Content-Security-Policy')!
  const nonce = /'nonce-([^']+)'/.exec(policy)![1]
  const pulse = '<script defer src="https://pulse.gillingh.am/p.js">'
  expect(page.slice(0, page.indexOf('</head>'))).toContain(pulse)
  expect(policy).toMatch(/script-src [^;]*https:\/\/pulse\.gillingh\.am\/p\.js/)
  expect(policy).toMatch(/connect-src [^;]*https:\/\/pulse\.gillingh\.am/)
  for (const [tag] of page.matchAll(/<script[^>]*>/g))
    if (tag !== pulse) expect(tag).toContain(nonce)
  expect(page).toContain('Billing opens soon')
  expect(page).not.toMatch(/polar\.sh|4242/)
  expect(page).not.toContain('id="consent"')
  expect(page).not.toContain('\u2014')
  expect(policy).not.toContain('ads-twitter')
  expect((await request('/x-pixel')).status).toBe(404)
  env.X_PIXEL_ID = 'abc12'
  const configured = await request('/')
  const withPixel = await configured.text()
  expect(withPixel).toContain('"pixel":true')
  expect(withPixel).toContain('id="consent"')
  // The tag would hash email fields, so it may never run in the page that has them.
  expect(withPixel + configured.headers.get('Content-Security-Policy')).not.toContain('ads-twitter')
  const frame = await request('/x-pixel')
  const tag = await frame.text()
  expect(tag).toContain("twq('config','abc12')")
  expect(tag).not.toMatch(/<input|<form/)
  expect(frame.headers.get('Content-Security-Policy')).toContain("frame-ancestors 'self'")
  env.X_PIXEL_ID = "');alert(1)//"
  expect((await request('/x-pixel')).status).toBe(404)
  db.close()
})

it('keeps the landing page specimen in step with the EPUB builder', async () => {
  // Run `npm run specimen` if this fails.
  const path = new URL('../src/specimen.ts', import.meta.url)
  expect(readFileSync(path, 'utf8')).toBe(await buildSpecimen())
})

it('tells the agent what went wrong', async () => {
  const { db, issue, call } = fixture()
  const key = await issue()
  const invalid = await call(key, 'send_article', { title: 'No content' })
  expect(invalid.content[0].text).toContain('content')
  const pdf = await call(key, 'send_file', { filename: 'x.pdf', base64_content: btoa('nope') })
  expect(pdf.content[0].text).toBe('File header does not match extension')
  db.close()
})

it('sends through the Cloudflare binding ahead of the fallback providers', async () => {
  const { db, env, paid, call } = fixture()
  const send = mail()
  env.EMAIL = { send }
  const http = vi.fn()
  vi.stubGlobal('fetch', http)
  const key = await paid()
  expect(await call(key, 'send_file', { ...pdf, dry_run: true })).toMatchObject({
    provider: 'dry_run',
  })
  expect(send).not.toHaveBeenCalled()
  expect(await call(key, 'send_file', pdf)).toMatchObject({
    provider: 'cloudflare',
    messageId: 'cf-1',
  })
  expect(send).toHaveBeenCalledExactlyOnceWith({
    to: 'reader@kindle.com',
    from: { email: 'send@presslinemcp.com', name: 'Pressline' },
    subject: 'read',
    text: expect.any(String),
    html: expect.any(String),
    attachments: [
      {
        content: new TextEncoder().encode('%PDF-test'),
        filename: 'read.pdf',
        type: 'application/pdf',
        disposition: 'attachment',
      },
    ],
  })
  await call(key, 'send_article', { title: 'Story', content: 'Hello' })
  const epub = send.mock.lastCall![0].attachments![0]
  expect(epub.type).toBe('application/epub+zip')
  expect(epub.content).toBeInstanceOf(Uint8Array)
  expect([...(epub.content as Uint8Array).subarray(0, 4)]).toEqual([0x50, 0x4b, 3, 4])
  expect(http).not.toHaveBeenCalled()

  vi.spyOn(console, 'error').mockImplementationOnce(() => {})
  send.mockRejectedValueOnce(Object.assign(new Error('Too big'), { code: 'E_CONTENT_TOO_LARGE' }))
  const failed = await call(key, 'send_file', pdf)
  expect(failed.content[0].text).toBe('cloudflare delivery failed (E_CONTENT_TOO_LARGE)')
  expect(await call(key, 'list_recent_sends')).toHaveLength(3)
  db.close()
})

it('sends paid editions only to Kindle addresses', async () => {
  const { db, env, paid, call, lastUser } = fixture()
  const send = mail()
  env.EMAIL = { send }
  const key = await paid()
  const point = (email: string) => {
    db.prepare('UPDATE users SET kindle_email=?').run(email)
    db.prepare("INSERT OR IGNORE INTO recipients(user_id,email,verified_at) VALUES(?,?,'now')").run(
      lastUser(),
      email,
    )
  }
  for (const email of ['me@kindle.com', 'me@free.kindle.com']) {
    point(email)
    expect(await call(key, 'send_file', pdf)).toMatchObject({ provider: 'cloudflare' })
    expect(send.mock.lastCall![0].to).toBe(email)
  }
  send.mockClear()
  for (const email of [
    'someone@gmail.com',
    'inbox@agentmail.to',
    'me@notkindle.com',
    'me@kindle.com.example.org',
    'me@evil.kindle.com',
  ]) {
    point(email)
    expect((await call(key, 'configure')).note).toContain('dry_run')
    const blocked = await call(key, 'send_file', pdf)
    expect(blocked.content[0].text).toMatch(/@kindle\.com and @free\.kindle\.com.*dry_run/)
    expect(await call(key, 'send_file', { ...pdf, dry_run: true })).toMatchObject({
      provider: 'dry_run',
    })
  }
  expect(send).not.toHaveBeenCalled()
  db.close()
})

it('reports the sender and notes addresses that are not Kindles', async () => {
  const { db, env, request, call } = fixture()
  env.EMAIL = { send: async () => {} }
  const create = async (kindle_email: string) =>
    (await request('/api/keys', { kindle_email })).json()
  const test = await create('Reader@agentmail.to')
  expect(test).toMatchObject({
    kindle_email: 'reader@agentmail.to',
    sender: 'send@presslinemcp.com',
    note: expect.stringContaining('@kindle.com'),
  })
  for (const config of Object.values(test.setup)) expect(config).toContain('Bearer ' + test.api_key)
  expect(await create('reader@kindle.com')).not.toHaveProperty('note')
  expect(await call(test.api_key, 'configure')).toMatchObject({
    sender: 'send@presslinemcp.com',
    setup_guide: expect.stringContaining('send@presslinemcp.com'),
  })
  env.FROM_EMAIL = 'books@example.org'
  expect((await create('reader@kindle.com')).sender).toBe('books@example.org')
  expect(await (await request('/')).text()).toContain('<code id="sender">books@example.org</code>')
  db.close()
})

it('redirects www pages to the apex domain and leaves API routes alone', async () => {
  const { db, env } = fixture()
  const get = (path: string) =>
    worker.fetch(new Request('https://www.presslinemcp.com' + path), env)
  for (const path of ['/?utm_source=x', '/apidocs']) {
    const response = await get(path)
    expect(response.status).toBe(301)
    expect(response.headers.get('Location')).toBe('https://presslinemcp.com' + path)
  }
  expect((await get('/api/health')).status).toBe(200)
  expect((await get('/mcp')).status).toBe(401)
  const page = await worker.fetch(new Request('https://presslinemcp.com/'), env)
  expect(await page.text()).toContain('https://presslinemcp.com/mcp')
  db.close()
})
