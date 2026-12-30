import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { Webhook } from 'standardwebhooks'
import { afterEach, expect, it, vi } from 'vitest'
import worker from '../src/index.js'
import type { Env } from '../src/env.js'
import { buildSpecimen } from '../../../scripts/build-specimen.mjs'

function fixture() {
  const db = new DatabaseSync(':memory:')
  for (const name of ['0001_init', '0002_visit_ref'])
    db.exec(readFileSync(new URL(`../migrations/${name}.sql`, import.meta.url), 'utf8'))
  const env = {
    POLAR_ACCESS_TOKEN: 'token',
    POLAR_WEBHOOK_SECRET: 'fixture-secret',
    POLAR_PRODUCT_ID: 'hosted',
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
        }
      },
      batch(statements: { run: () => void }[]) {
        statements.forEach((stmt) => stmt.run())
      },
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
  return { db, env, request, issue, call }
}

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

it('links checkout to the authenticated user and rejects forged or stale subscription changes', async () => {
  const { db, issue, request, call } = fixture()
  const key = await issue('live')
  const user = db.prepare('SELECT id FROM users').get()?.id
  const mock = vi.fn(async () =>
    Response.json({ id: 'checkout', url: 'https://sandbox.polar.sh/test' }),
  )
  vi.stubGlobal('fetch', mock)
  expect((await request('/api/checkout', {}, key)).status).toBe(201)
  expect(mock).toHaveBeenCalledWith(
    'https://sandbox-api.polar.sh/v1/checkouts/',
    expect.objectContaining({ body: expect.stringContaining(String(user)) }),
  )
  const send = async (status: string, time: number, secret = 'fixture-secret') => {
    const data = {
      type: 'subscription.updated',
      timestamp: new Date(time).toISOString(),
      data: {
        id: 'subscription',
        product_id: 'hosted',
        metadata: { user_id: user },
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
  expect(await call(key, 'configure')).toMatchObject({ plan: 'hosted' })
  expect(
    await call(key, 'send_file', { filename: 'read.pdf', base64_content: btoa('%PDF-test') }),
  ).toMatchObject({ provider: 'resend' })
  expect((await send('canceled', 3)).status).toBe(200)
  expect((await send('active', 2)).status).toBe(200)
  expect(await call(key, 'configure')).toMatchObject({ plan: 'free' })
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
  expect(page).toContain('Test Checkout (Polar Sandbox)')
  expect(page).toContain('X PIXEL SLOT')
  expect(page).not.toContain('\u2014')
  expect(page + policy).not.toContain('ads-twitter')
  env.X_PIXEL_ID = 'abc12'
  const configured = await request('/')
  expect(await configured.text()).toContain("twq('config','abc12')")
  expect(configured.headers.get('Content-Security-Policy')).toContain('ads-twitter')
  env.X_PIXEL_ID = "');alert(1)//"
  expect(await (await request('/')).text()).not.toContain('alert(1)')
  db.close()
})

it('keeps the landing page specimen in step with the EPUB builder', async () => {
  // Run `npm run specimen` if this fails.
  const path = new URL('../src/specimen.ts', import.meta.url)
  expect(readFileSync(path, 'utf8')).toBe(await buildSpecimen())
})

it('activates the account named by a checkout link reference', async () => {
  const { db, request, call } = fixture()
  const created = await request('/api/keys', { kindle_email: 'reader@kindle.com' })
  const { api_key, checkout_url, sender, setup } = await created.json()
  expect(sender).toBe('mail@example.org')
  for (const config of Object.values(setup)) expect(config).toContain('Bearer ' + api_key)
  const now = new Date()
  const event = {
    type: 'subscription.active',
    timestamp: now.toISOString(),
    data: {
      id: 'sub',
      product_id: 'hosted',
      status: 'active',
      customer: { external_id: 'someone-else' },
      metadata: { reference_id: new URL(checkout_url).searchParams.get('reference_id') },
    },
  }
  const response = await request('/api/webhooks/polar', event, '', {
    'webhook-id': 'e1',
    'webhook-timestamp': String(Math.floor(now.getTime() / 1000)),
    'webhook-signature': new Webhook(btoa('fixture-secret')).sign('e1', now, JSON.stringify(event)),
  })
  expect(response.status).toBe(200)
  expect(await call(api_key, 'configure')).toMatchObject({ plan: 'hosted' })
  db.close()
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
  const { db, env, issue, call } = fixture()
  const send = vi.fn<NonNullable<Env['EMAIL']>['send']>(async () => ({ messageId: 'cf-1' }))
  env.EMAIL = { send }
  const http = vi.fn()
  vi.stubGlobal('fetch', http)
  const key = await issue('live')
  db.exec("UPDATE users SET plan='hosted'")
  const pdf = { filename: 'read.pdf', base64_content: btoa('%PDF-test') }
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

it('sends real email only to Kindle addresses and allowlisted test inboxes', async () => {
  const { db, env, issue, call } = fixture()
  const send = vi.fn<NonNullable<Env['EMAIL']>['send']>(async () => ({ messageId: 'cf-1' }))
  env.EMAIL = { send }
  env.TEST_RECIPIENT_ALLOWLIST = 'other@example.org, Tester@AgentMail.to'
  const key = await issue('live')
  db.exec("UPDATE users SET plan='hosted'")
  const pdf = { filename: 'read.pdf', base64_content: btoa('%PDF-test') }
  for (const kindle_email of ['me@kindle.com', 'me@free.kindle.com', 'tester@agentmail.to']) {
    await call(key, 'configure', { kindle_email })
    expect(await call(key, 'send_file', pdf)).toMatchObject({ provider: 'cloudflare' })
    expect(send.mock.lastCall![0].to).toBe(kindle_email)
  }
  send.mockClear()
  for (const kindle_email of [
    'someone@gmail.com',
    'me@notkindle.com',
    'me@kindle.com.example.org',
    'me@evil.kindle.com',
    'agentmail.to@example.org',
  ]) {
    expect((await call(key, 'configure', { kindle_email })).note).toContain('dry_run')
    const blocked = await call(key, 'send_file', pdf)
    expect(blocked.isError).toBe(true)
    expect(blocked.content[0].text).toMatch(/@kindle\.com and @free\.kindle\.com.*dry_run/)
    expect(await call(key, 'send_file', { ...pdf, dry_run: true })).toMatchObject({
      provider: 'dry_run',
    })
  }
  delete env.TEST_RECIPIENT_ALLOWLIST
  await call(key, 'configure', { kindle_email: 'tester@agentmail.to' })
  expect((await call(key, 'send_file', pdf)).isError).toBe(true)
  expect(send).not.toHaveBeenCalled()
  db.close()
})

it('reports the sender and accepts test inboxes with a note', async () => {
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
  expect(await create('reader@kindle.com')).not.toHaveProperty('note')
  expect(await call(test.api_key, 'configure')).toMatchObject({
    sender: 'send@presslinemcp.com',
    setup_guide: expect.stringContaining('send@presslinemcp.com'),
    note: expect.any(String),
  })
  expect(
    await call(test.api_key, 'configure', { kindle_email: 'me@kindle.com' }),
  ).not.toHaveProperty('note')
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
