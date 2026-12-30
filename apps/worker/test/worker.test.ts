import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import worker from '../src/index.js'
import type { Env } from '../src/env.js'
import { landing } from '../src/landing.js'
import { gallery } from '../src/gallery.js'
import { fingerprint } from '../../../scripts/build-gallery.mjs'
import { fixture } from './fixture.js'

const amazon = 'https://www.amazon.com/hz/mycd/myx#/home/settings/pdoc'
const pdf = { filename: 'read.pdf', base64_content: btoa('%PDF-test') }
const mail = () => vi.fn<NonNullable<Env['EMAIL']>['send']>(async () => ({ messageId: 'cf-1' }))

afterEach(() => vi.unstubAllGlobals())

it('authenticates MCP requests, advertises hosted tool schemas, and isolates history by key', async () => {
  const { db, issue, request, call } = fixture()
  for (const body of [undefined, { jsonrpc: '2.0', method: 'initialize', id: 1 }]) {
    const response = await request('/mcp', body)
    expect(response.status).toBe(401)
    expect(response.headers.get('WWW-Authenticate')).toBe(
      'Bearer realm="pressline", resource_metadata="https://example.com/.well-known/oauth-protected-resource"',
    )
  }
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
  expect(tools.map((tool: { name: string }) => tool.name)).toEqual(
    expect.arrayContaining([
      'check_setup',
      'setup_kindle',
      'send_test_book',
      'start_checkout',
      'add_feed',
      'remove_feed',
      'list_feeds',
      'set_digest_schedule',
      'send_digest_now',
    ]),
  )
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
  const { db, env, request, issue, call, stripe, live, lastUser } = fixture()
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
      id: 'sub_test' + user_id.replaceAll('-', ''),
      items: { data: [{ price: { id: 'price_month' } }] },
      status: 'active',
      metadata: { user_id },
    }
    expect((await stripe(data)).status).toBe(200)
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
    await stripe({
      id: 'sub_real' + user_id.replaceAll('-', ''),
      items: { data: [{ price: { id: 'price_year' } }] },
      status: 'active',
      metadata: { user_id },
    })
  await refused()
  expect(send).not.toHaveBeenCalled()
  db.close()
})

it('opens real billing from configuration alone and refuses sandbox settings', async () => {
  const { db, env, request, issue, call, lastUser, live } = fixture()
  const billing = async () => (await (await request('/api/health')).json()).billing
  expect(await billing()).toBe('test')
  env.STRIPE_ENV = 'production'
  expect(await billing()).toBe('misconfigured')
  live()
  expect(await billing()).toBe('live')
  env.STRIPE_PRICE_MONTHLY = 'price_1UsOF908WrQYH15ODzr1Jt3s'
  expect(await billing()).toBe('misconfigured')
  live()
  delete env.STRIPE_WEBHOOK_SECRET
  expect(await billing()).toBe('misconfigured')
  expect(await (await request('/')).text()).toContain('id="waitlist"')
  live()
  const page = await (await request('/')).text()
  expect(page).not.toContain('id="waitlist"')
  expect(page).toContain('<a class="btn solid" href="/install">Set it up</a>\n</div>')
  const key = await issue('live')
  expect(key).toMatch(/^pl_live_/)
  const forms: URLSearchParams[] = []
  vi.stubGlobal('fetch', async (endpoint: string, init: RequestInit) => {
    expect(endpoint).toBe('https://api.stripe.com/v1/checkout/sessions')
    expect(init.method).toBe('POST')
    forms.push(init.body as URLSearchParams)
    return Response.json({ url: 'https://checkout.stripe.com/example' })
  })
  const user = lastUser()
  const { url } = await (await request('/api/checkout', {}, key)).json()
  expect(url).toBe('https://checkout.stripe.com/example')
  expect(Object.fromEntries(forms[0])).toEqual({
    mode: 'subscription',
    'line_items[0][price]': 'price_month',
    'line_items[0][quantity]': '1',
    client_reference_id: user,
    'subscription_data[metadata][user_id]': user,
    success_url: 'https://presslinemcp.com/?checkout=success&checkout_id={CHECKOUT_SESSION_ID}',
    cancel_url: 'https://presslinemcp.com/',
  })
  expect((await request('/api/checkout', { plan: 'week' }, key)).status).toBe(400)
  expect((await request('/api/checkout', { plan: 'year' }, key)).status).toBe(201)
  expect((await request('/api/checkout', {}, await issue('test'))).status).toBe(409)
  expect(await call(key, 'configure', { start_checkout: true, plan: 'year' })).toMatchObject({
    checkout_url: url,
  })
  expect(await call(key, 'start_checkout')).toMatchObject({ checkout_url: url })
  expect(await call(key, 'start_checkout', { plan: 'year' })).toMatchObject({ checkout_url: url })
  expect((await call(key, 'start_checkout', { plan: 'week' })).isError).toBe(true)
  expect((await call(await issue(), 'start_checkout')).isError).toBe(true)
  expect(forms.every((form) => form.get('client_reference_id') === user)).toBe(true)
  expect(forms.slice(1).map((form) => form.get('line_items[0][price]'))).toEqual([
    'price_year',
    'price_year',
    'price_month',
    'price_year',
  ])
  delete env.HASH_SECRET
  expect((await request('/api/health')).status).toBe(503)
  db.close()
})

it('rejects invalid signatures, test events, unrelated prices and stale subscription changes', async () => {
  const { db, live, issue, stripe, call, lastUser, request } = fixture()
  live()
  const key = await issue('live')
  const access = async () => (await call(key, 'configure')).access
  const sub = {
    id: 'sub_example',
    status: 'active',
    metadata: { user_id: lastUser() },
    items: { data: [{ price: { id: 'price_year' } }] },
  }
  expect((await stripe(sub, undefined, { secret: 'wrong' })).status).toBe(403)
  expect(
    (await stripe(sub, undefined, { timestamp: Math.floor(Date.now() / 1000) - 301 })).status,
  ).toBe(403)
  await stripe(sub, undefined, { livemode: false })
  await stripe({ ...sub, items: { data: [{ price: { id: 'price_other' } }] } })
  expect(await access()).toBe('preview')
  expect((await stripe(sub, undefined, { created: 10 })).status).toBe(200)
  expect(await access()).toBe('paid')
  expect((await request('/api/checkout', {}, key)).status).toBe(409)
  await stripe({ ...sub, status: 'past_due' }, 'customer.subscription.updated', { created: 11 })
  expect(await access()).toBe('preview')
  await stripe({ ...sub, status: 'trialing' }, 'customer.subscription.updated', { created: 12 })
  expect(await access()).toBe('paid')
  await stripe(sub, 'customer.subscription.deleted', { created: 12 })
  await stripe(sub, 'customer.subscription.updated', { created: 11 })
  expect(await access()).toBe('preview')
  db.close()
})

it('processes cancellations when signups close, even if subscription metadata was cleared', async () => {
  const { db, env, paid, stripe, call, lastUser } = fixture()
  const key = await paid()
  expect(await call(key, 'configure')).toMatchObject({ access: 'paid' })
  env.STRIPE_ENV = 'test'
  const sub = {
    id: 'sub_' + lastUser().replaceAll('-', ''),
    status: 'canceled',
    items: { data: [{ price: { id: 'price_year' } }] },
  }
  await stripe(sub, 'customer.subscription.deleted', { livemode: true })
  expect(await call(key, 'configure')).toMatchObject({ access: 'preview' })
  db.close()
})

it('checks subscription status for paid and failed invoices', async () => {
  const { db, live, issue, stripe, call, lastUser } = fixture()
  live()
  const key = await issue('live')
  const sub = {
    id: 'sub_invoice',
    livemode: true,
    status: 'active',
    metadata: { user_id: lastUser() },
    items: { data: [{ price: { id: 'price_month' } }] },
  }
  vi.stubGlobal('fetch', async (path: string) => {
    expect(path).toBe('https://api.stripe.com/v1/subscriptions/sub_invoice')
    return Response.json(sub)
  })
  await stripe({ parent: { subscription_details: { subscription: sub.id } } }, 'invoice.paid')
  expect(await call(key, 'configure')).toMatchObject({ access: 'paid' })
  sub.status = 'past_due'
  await stripe({ subscription: sub.id }, 'invoice.payment_failed')
  expect(await call(key, 'configure')).toMatchObject({ access: 'preview' })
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
  vi.stubGlobal('fetch', async () => Response.json({ url: 'https://checkout.stripe.com/test' }))
  const { url } = await (await request('/api/checkout', {}, key)).json()
  expect(url).toBe('https://checkout.stripe.com/test')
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
    if (method === 'initialize') {
      expect(rpc.result.protocolVersion).toBe('2025-06-18')
      expect(rpc.result.instructions).toContain('check_setup')
      expect(rpc.result.instructions).toContain(amazon)
      expect(rpc.result.instructions).not.toMatch(/\bMCP\b|endpoint|API key|—/i)
    } else expect(rpc.result).toEqual({})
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
  const { db, env, request, call, stripe, live, operator, lastUser } = fixture()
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
  const pay = async (id: string) => {
    const livemode = env.STRIPE_ENV === 'production'
    const user_id = lastUser()
    const sub = {
      id,
      livemode,
      status: 'active',
      metadata: { user_id },
      items: { data: [{ price: { id: 'price_month' } }] },
    }
    vi.stubGlobal('fetch', async (path: string) =>
      path.endsWith('checkout/sessions')
        ? Response.json({ url: 'https://checkout.stripe.com/example' })
        : Response.json(sub),
    )
    await stripe(sub)
    return stripe(
      {
        id: livemode ? 'cs_live_abc' : 'cs_test_abc',
        client_reference_id: user_id,
        mode: 'subscription',
        subscription: id,
      },
      'checkout.session.completed',
    )
  }
  await pay('sub_sandbox')
  const status = '/api/checkout/status?checkout_id=cs_test_abc'
  expect(await (await request(status)).json()).toEqual({ active: true, test: true })
  expect((await request('/api/checkout/status?checkout_id=x')).status).toBe(400)
  live()
  const key = await create(spring)
  await request('/api/checkout', {}, key)
  await pay('sub_real')
  await pay('sub_real')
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
    // The seller of the hosted service. Stripe takes the payments.
    expect(page.slice(page.indexOf('<main'), page.indexOf('</main>'))).toContain(
      'PhoneScreen AI LLC',
    )
    expect(page).toContain('Stripe')
    expect(page).not.toMatch(/\u2014|undefined|gmail|Polar/)
    expect(response.headers.get('Content-Security-Policy')).not.toContain('ads-twitter')
  }
  expect(await (await request('/terms')).text()).toContain('Billing is not open yet')
  live()
  expect(await (await request('/terms')).text()).not.toContain('Billing is not open yet')
  db.close()
})

it('gives every public page a link preview with a real image', async () => {
  const { db, env, request } = fixture()
  const image = 'https://presslinemcp.com/og.png?v=4'
  const titles = new Set<string>()
  for (const path of ['/', '/install', '/privacy', '/terms']) {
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
  expect(titles.size).toBe(4)
  env.X_PIXEL_ID = 'abc12'
  expect(await (await request('/x-pixel')).text()).not.toMatch(/og:|twitter:/)
  const png = readFileSync(new URL('../public' + new URL(image).pathname, import.meta.url))
  expect(png.toString('latin1', 1, 4)).toBe('PNG')
  expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630])
  db.close()
})

it('keeps the public copy plain, gray and true to the prices', async () => {
  const { db, request, live } = fixture()
  for (const billing of ['closed', 'open']) {
    if (billing === 'open') live()
    const page = await (await request('/')).text()
    expect(page).toMatch(/<meta name="description" content="[^"]*Substacks[^"]*every morning/)
    const text = page.slice(page.indexOf('<main')).replace(/<script.*?<\/script>/gs, '')
    expect(text).toContain('$5 a month or $50 a year')
    expect(page.slice(page.indexOf('id="pricing"'), page.indexOf('id="questions"'))).toContain(
      'Prefer to run it yourself? <a href="https://github.com/Gillinghammer/pressline-mcp">Get Pressline free on GitHub</a>',
    )
    expect(text.includes('Billing opens soon')).toBe(billing === 'closed')
    // Only test books are mailed until billing opens, so the page has to say so.
    expect(text.includes('Sending is not open yet')).toBe(billing === 'closed')
    expect(text.match(/<h1>/g)).toHaveLength(1)
    // An earlier version showed this post. We are not sure we may.
    expect(page).not.toMatch(/Wait But Why|waitbutwhy|Tim Urban/i)
    // Technical words belong in the developers section. Addresses to copy are left out here.
    const main = text
      .slice(0, text.indexOf('id="developers"'))
      .replace(/<(code|pre)\b.*?<\/\1>/gs, '')
    const words = main.replace(/<[^>]*>/g, ' ')
    expect(words).toContain('Set it up')
    expect(words).not.toMatch(
      /\b(MCP|endpoint|server|remote|EPUB|JSON|self-host\w*|config\w*|OAuth|API|key)\b/i,
    )
  }
  for (const path of ['/', '/install', '/privacy', '/terms']) {
    const page = await (await request(path)).text()
    expect(page).toContain('Pressline is a PhoneScreen AI LLC company.')
    // The privacy policy names the companies that handle personal data. No other page says who hosts us.
    if (path !== '/privacy') expect(page).not.toMatch(/Cloudflare|Workers|\bD1\b/)
    const colors = [...page.matchAll(/(?:#|%23)([0-9a-f]{6}|[0-9a-f]{3})\b/gi)]
    expect(colors.length).toBeGreaterThan(5)
    for (const [, color] of colors) expect(color).toMatch(/^(.)\1\1$|^(..)\2\2$/)
  }
  db.close()
})

it('sends people to an install page with steps, copy buttons and a loop for each app', async () => {
  const { db, request, live } = fixture()
  for (const billing of ['closed', 'open']) {
    if (billing === 'open') live()
    const home = await (await request('/')).text()
    for (const id of ['claude', 'chatgpt', 'other']) expect(home).toContain(`/install#${id}`)
    const response = await request('/install')
    expect(response.status).toBe(200)
    expect(response.headers.get('Content-Security-Policy')).toContain('media-src blob:')
    const page = await response.text()
    // Nobody copies a key, and the assistant asks for the Kindle address.
    expect(page).not.toMatch(/<form|<input|Bearer|YOUR_API_KEY|undefined|\u2014/)
    expect(page.match(/<h1>/g)).toHaveLength(1)
    expect(page.includes('is not open yet')).toBe(billing === 'closed')
    expect(page.includes('$5 a month or $50 a year')).toBe(billing === 'open')
    const loops = [...page.matchAll(/data-src="([^"]+)" poster="([^"]+)"/g)]
    expect(loops).toHaveLength(3)
    for (const path of loops.flatMap(([, video, poster]) => [video, poster]))
      expect(readFileSync(new URL('../public' + path, import.meta.url)).length).toBeGreaterThan(1e4)
    const text = (id: string) => new RegExp(`id="${id}">(.*?)</code>`).exec(page)![1]
    const copies = [...page.matchAll(/data-copy="([^"]+)"/g)]
    expect(copies.length).toBeGreaterThan(5)
    for (const [, id] of copies) expect(text(id)).toBeTruthy()
    const address = 'https://example.com/mcp'
    expect(text('claude-address')).toBe(address)
    expect(text('chatgpt-address')).toBe(address)
    expect(JSON.parse(text('cursor-add'))).toEqual({ mcpServers: { pressline: { url: address } } })
    // Links within each page all lead somewhere.
    for (const html of [home, page])
      for (const [, id] of html.matchAll(/href="#([\w-]+)"/g))
        if (id !== 'top') expect(html).toContain(`id="${id}"`)
    for (const [, id] of home.matchAll(/href="\/install#([\w-]+)"/g))
      expect(page).toContain(`id="${id}"`)
  }
  db.close()
})

it('says the price and offers checkout before an unpaid reader is told setup is done', async () => {
  const { db, env, issue, call, live, paid, request, lastUser } = fixture()
  live()
  env.EMAIL = { send: mail() }
  const key = await issue('live')
  const start = await request('/mcp', { jsonrpc: '2.0', id: 1, method: 'initialize' }, key)
  const { instructions } = (await start.json()).result
  // Codex may only read the first 512 characters.
  expect(instructions.slice(0, 512)).toContain('$5 a month or $50 a year')
  expect((await call(key, 'setup_kindle', {})).setup_next_step).not.toContain('start_checkout')
  await call(key, 'setup_kindle', { confirmed_amazon_approval: true })
  await call(key, 'send_test_book')
  const done = await call(key, 'setup_kindle', { arrived: true })
  expect(done).toMatchObject({ kindle_verified: true, setup_complete: false })
  expect(done.setup_next_step).toContain('$5 a month or $50 a year')
  expect(done.setup_next_step).toContain('start_checkout')
  const send = await call(key, 'send_file', pdf)
  expect(send.isError).toBe(true)
  expect(send.content[0].text).toMatch(/^Nothing was sent.*start_checkout/)
  vi.stubGlobal('fetch', async () => Response.json({ url: 'https://checkout.stripe.com/example' }))
  expect(await call(key, 'start_checkout')).toMatchObject({
    checkout_url: 'https://checkout.stripe.com/example',
    setup_next_step: expect.stringContaining('check_setup'),
  })
  const yearly = await call(key, 'configure', { start_checkout: true, plan: 'year' })
  expect(yearly).toMatchObject({
    checkout_url: 'https://checkout.stripe.com/example',
    setup_next_step: expect.stringContaining('Do not give them a second link'),
  })
  // No other field may send the assistant back for another link.
  expect(JSON.stringify(yearly)).not.toContain('start_checkout')
  // The payment can arrive before the webhook, so nobody who paid is sent to pay again.
  const waiting = await call(key, 'check_setup')
  expect(waiting.subscribed).toBe(false)
  expect(waiting.setup_next_step).toContain('do not give them another link')
  // An old test key cannot subscribe. It is sent to sign in instead.
  const old = await issue('test')
  expect((await call(old, 'start_checkout')).content[0].text).toContain('/install')
  // Paying before the Kindle is ready still shows as paid.
  const early = await paid()
  db.prepare('DELETE FROM recipients WHERE user_id=?').run(lastUser())
  expect(await call(early, 'check_setup')).toMatchObject({
    subscribed: true,
    setup_complete: false,
  })
  // A subscriber is done, and can turn on the daily issue.
  const subscriber = await paid()
  expect(await call(subscriber, 'check_setup')).toMatchObject({
    setup_complete: true,
    setup_next_step: null,
  })
  expect(
    await call(subscriber, 'set_digest_schedule', { enabled: true, timezone: 'UTC' }),
  ).toMatchObject({ schedule: { enabled: true } })
  db.close()
})

it('gives the secure address to copy even when the page is opened over http', async () => {
  const options = { open: true, askFirst: false, pixel: false }
  const page = await landing({ ...options, origin: 'http://presslinemcp.com' }).text()
  expect(page).toContain('https://presslinemcp.com/mcp')
  expect(page).not.toContain('http://presslinemcp.com')
  expect(await landing({ ...options, origin: 'http://localhost:8787' }).text()).toContain(
    'http://localhost:8787/mcp',
  )
})

it('describes the email sign-in in the privacy policy and terms', async () => {
  const { db, request } = fixture()
  for (const path of ['/privacy', '/terms'])
    expect(await (await request(path)).text()).toMatch(/sign-in link/)
  db.close()
})

it('lets Claude reach /mcp with a key and turns other sites away', async () => {
  const { db, issue, request } = fixture()
  const key = await issue()
  const list = { jsonrpc: '2.0', id: 1, method: 'tools/list' }
  const from = async (Origin: string, path = '/mcp', body: object = list, auth = key) =>
    (await request(path, body, auth, { Origin })).status
  for (const origin of ['https://claude.ai', 'https://www.claude.com', 'https://api.anthropic.com'])
    expect(await from(origin)).toBe(200)
  for (const origin of [
    'https://claude.ai.example.org',
    'https://notclaude.ai',
    'http://claude.ai',
  ])
    expect(await from(origin)).toBe(403)
  expect(await from('https://claude.ai', '/mcp', list, '')).toBe(401)
  const form = { kindle_email: 'reader@kindle.com' }
  expect(await from('https://claude.ai', '/api/keys', form)).toBe(403)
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
  expect(policy).toContain("img-src 'self' data:;")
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
  // The tag would hash email fields, and the waitlist has one, so it never runs in this page.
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

it('shows a gallery of real Kindle pages, in step with the EPUB builder', async () => {
  // Run `npm run gallery` if this fails.
  expect(gallery.built).toBe(await fingerprint())
  const { db, request } = fixture()
  const page = await (await request('/')).text()
  const folder = new URL('../public/gallery/', import.meta.url)
  expect(readdirSync(folder).sort()).toEqual(gallery.tiles.map(({ id }) => id + '.png').sort())
  expect(gallery.tiles.length).toBeGreaterThanOrEqual(7)
  for (const { id, label, alt } of gallery.tiles) {
    expect(label.split(' ').length).toBeLessThanOrEqual(3)
    expect(alt.length).toBeGreaterThan(40)
    expect(page).toContain(`src="/gallery/${id}.png" width="728" height="970" alt="${alt}"`)
    expect(page).toContain(`<figcaption>${label}</figcaption>`)
    const png = readFileSync(new URL(id + '.png', folder))
    // The size, then 4 bits a pixel and color type 0: the 16 grays of an e-ink screen.
    expect([png.readUInt32BE(16), png.readUInt32BE(20), png[24], png[25]]).toEqual([728, 970, 4, 0])
  }
  // The license of the Substack post asks for its author, a link and the license.
  const { url, author, license, licenseUrl } = gallery.credit
  expect(page).toContain(`<a href="${url}">${author}</a>, <a href="${licenseUrl}">${license}</a>`)
  db.close()
})

it('tells the agent what went wrong', async () => {
  const { db, issue, call } = fixture()
  const key = await issue()
  const invalid = await call(key, 'send_article', { title: 'No content' })
  expect(invalid.content[0].text).toContain('content')
  const pdf = await call(key, 'send_file', { filename: 'x.pdf', base64_content: btoa('nope') })
  expect(pdf.content[0].text).toBe('File header does not match extension')
  expect(pdf.content[1].text).toContain(amazon)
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

it('schedules only eligible newspapers once and preserves stories on preview or delivery failure', async () => {
  const { env, call, operator, issue, db } = fixture()
  const send = mail()
  env.EMAIL = { send }
  const reader = await operator()
  const preview = await issue()
  vi.stubGlobal(
    'fetch',
    async () =>
      new Response(
        '<rss><channel><title>News</title><item><title>First story</title><description>Some news today.</description></item></channel></rss>',
      ),
  )
  for (const key of [reader, preview]) {
    expect(await call(key, 'add_feed', { url: 'https://news.substack.com' })).toMatchObject({
      feeds: ['https://news.substack.com/feed'],
    })
  }
  const daily = { enabled: true, timezone: 'America/New_York' }
  expect(await call(reader, 'set_digest_schedule', daily)).not.toHaveProperty('isError')
  const refused = await call(preview, 'set_digest_schedule', daily)
  expect(refused.isError).toBe(true)
  expect(refused.content[0].text).toContain('Nothing was changed')
  expect((await call(preview, 'list_feeds')).schedule).toMatchObject({ enabled: false })
  // Turning it off always works. A schedule left from a subscription that ended sends nothing.
  expect(
    await call(preview, 'set_digest_schedule', { ...daily, enabled: false }),
  ).not.toHaveProperty('isError')
  db.prepare("UPDATE newspapers SET state=json_set(state,'$.schedule.enabled',json('true'))").run()
  expect(await call(reader, 'send_digest_now', { dry_run: true })).toMatchObject({
    provider: 'dry_run',
    issue: 1,
  })
  send.mockRejectedValueOnce(new Error('test delivery failure'))
  const logging = vi.spyOn(console, 'error').mockImplementation(() => {})
  try {
    expect(await call(reader, 'send_digest_now')).toMatchObject({ isError: true })
  } finally {
    logging.mockRestore()
  }
  expect(await call(reader, 'list_feeds')).toMatchObject({ issue: 0 })
  const tick = { cron: '0 * * * *', scheduledTime: Date.parse('2026-12-30T11:00:00Z') }
  await Promise.all([worker.scheduled(tick, env), worker.scheduled(tick, env)])
  await worker.scheduled(tick, env)
  expect(send).toHaveBeenCalledTimes(2)
  expect(await call(reader, 'list_feeds')).toMatchObject({ issue: 1 })
  expect(await call(preview, 'list_feeds')).toMatchObject({ issue: 0 })
  expect(await call(reader, 'send_digest_now')).toMatchObject({ message: 'No new stories.' })
  expect(await call(reader, 'remove_feed', { url: 'https://news.substack.com' })).toMatchObject({
    feeds: [],
  })
  db.close()
})

it('guides a reader from a blank account through delivery and confirms only that address', async () => {
  const { db, env, issue, call, request } = fixture()
  const key = await issue()
  db.prepare("UPDATE users SET kindle_email=''").run()
  const send = mail()
  env.EMAIL = { send }
  const first = await call(key, 'check_setup')
  expect(first).toMatchObject({
    kindle_email: null,
    setup_complete: false,
    setup_next_step: expect.stringContaining(amazon),
  })
  expect((await call(key, 'configure')).setup_next_step).toBe(first.setup_next_step)
  const history = await request(
    '/mcp',
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: { name: 'list_recent_sends' },
    },
    key,
  )
  const { result } = await history.json()
  expect(JSON.parse(result.content[0].text)).toEqual([])
  expect(result.content[1].text).toContain(first.setup_next_step)
  expect((await call(key, 'send_test_book')).isError).toBe(true)
  const saved = await call(key, 'setup_kindle', { kindle_email: 'Book@free.kindle.com' })
  expect(saved.kindle_email).toBe('book@free.kindle.com')
  expect(saved.setup_next_step).toContain(amazon)
  expect(saved.setup_next_step).toContain('send@presslinemcp.com')
  expect((await call(key, 'send_test_book')).isError).toBe(true)
  await call(key, 'setup_kindle', { confirmed_amazon_approval: true })
  expect((await call(key, 'setup_kindle', { arrived: true })).isError).toBe(true)
  expect((await call(key, 'send_test_book', { kindle_email: 'other@kindle.com' })).isError).toBe(
    true,
  )
  expect(send).not.toHaveBeenCalled()
  const book = await call(key, 'send_test_book')
  expect(book).toMatchObject({
    provider: 'cloudflare',
    setup_next_step: expect.stringMatching(/arriv/i),
  })
  const message = send.mock.lastCall![0]
  expect(message.to).toBe(saved.kindle_email)
  const attachment = message.attachments![0]
  expect(attachment.type).toBe('application/epub+zip')
  expect([...(attachment.content as Uint8Array).subarray(0, 4)]).toEqual([80, 75, 3, 4])
  expect(await call(key, 'list_recent_sends')).toMatchObject([{ filename: attachment.filename }])
  expect(await call(key, 'check_setup')).toMatchObject({ test_sent: true, setup_complete: false })
  expect(await call(key, 'setup_kindle', { arrived: true })).toMatchObject({
    setup_complete: false,
    kindle_verified: true,
    setup_next_step: expect.stringContaining('Billing opens soon'),
  })
  await call(key, 'configure', { kindle_email: 'another@kindle.com' })
  expect(await call(key, 'check_setup')).toMatchObject({
    confirmed_amazon_approval: false,
    test_sent: false,
    kindle_verified: false,
    setup_complete: false,
  })
  db.close()
})

it('shares three lifetime preview test books across addresses and concurrent calls', async () => {
  const { db, env, issue, call } = fixture()
  const key = await issue()
  const send = mail()
  env.EMAIL = { send }
  const approve = (kindle_email: string) =>
    call(key, 'setup_kindle', { kindle_email, confirmed_amazon_approval: true })
  await approve('a@kindle.com.example.org')
  expect((await call(key, 'send_test_book')).isError).toBe(true)
  expect(send).not.toHaveBeenCalled()
  await approve('inbox@agentmail.to')
  expect((await call(key, 'send_test_book')).provider).toBe('cloudflare')
  expect(send.mock.lastCall![0].to).toBe('inbox@agentmail.to')
  await approve('reader@kindle.com')
  const results = await Promise.all(Array.from({ length: 5 }, () => call(key, 'send_test_book')))
  expect(results.filter((book) => book.provider === 'cloudflare')).toHaveLength(2)
  db.prepare('DELETE FROM counters').run()
  expect((await call(key, 'send_test_book')).isError).toBe(true)
  expect(send).toHaveBeenCalledTimes(3)
  expect(await call(key, 'list_recent_sends')).toHaveLength(3)
  db.close()
})

it('charges preview test books to the same network budget as ordinary previews', async () => {
  const { db, env, issue, call } = fixture()
  const key = await issue()
  const send = mail()
  env.EMAIL = { send }
  await call(key, 'setup_kindle', { confirmed_amazon_approval: true })
  await call(key, 'send_test_book')
  const other = await issue()
  await call(other, 'send_file', pdf)
  expect(
    db.prepare("SELECT count FROM counters WHERE bucket LIKE 'build-net:%'").get()?.count,
  ).toBe(2)
  db.prepare("UPDATE counters SET count=60 WHERE bucket LIKE 'build-net:%'").run()
  expect((await call(key, 'send_test_book')).isError).toBe(true)
  expect(send).toHaveBeenCalledTimes(1)
  db.close()
})

it('uses regular send quotas and recipient rules for paid and operator test books', async () => {
  const { db, env, call, paid, operator } = fixture()
  const send = mail()
  env.EMAIL = { send }
  const key = await paid()
  await call(key, 'setup_kindle', {
    kindle_email: 'new@kindle.com',
    confirmed_amazon_approval: true,
  })
  for (let count = 0; count < 4; count++)
    expect((await call(key, 'send_test_book')).provider).toBe('cloudflare')
  expect((await call(key, 'send_file', pdf)).isError).toBe(true)
  await call(key, 'setup_kindle', { arrived: true })
  for (let count = 0; count < 6; count++)
    expect((await call(key, 'send_file', pdf)).provider).toBe('cloudflare')
  expect((await call(key, 'send_test_book')).isError).toBe(true)
  expect(send).toHaveBeenCalledTimes(10)
  const admin = await operator()
  await call(admin, 'setup_kindle', { confirmed_amazon_approval: true })
  expect((await call(admin, 'send_test_book')).provider).toBe('cloudflare')
  await call(admin, 'setup_kindle', {
    kindle_email: 'reader@kindle.com',
    confirmed_amazon_approval: true,
  })
  expect((await call(admin, 'send_test_book')).isError).toBe(true)
  expect(send).toHaveBeenCalledTimes(11)
  db.close()
})
