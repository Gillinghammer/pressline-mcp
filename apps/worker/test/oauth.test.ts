import { createHash } from 'node:crypto'
import { expect, it, vi } from 'vitest'
import worker from '../src/index.js'
import { fixture } from './fixture.js'
import type { Env } from '../src/env.js'

const origin = 'https://example.com'
const redirect_uri = 'http://127.0.0.1:3271/callback'
const verifier = 'v'.repeat(64)
const code_challenge = createHash('sha256').update(verifier).digest('base64url')

function setup() {
  const f = fixture()
  const kv = new Map<string, string>()
  f.env.OAUTH_KV = {
    async get(key: string, options?: { type: string }) {
      const value = kv.get(key)
      return value && options?.type === 'json' ? JSON.parse(value) : (value ?? null)
    },
    async put(key: string, value: string) {
      kv.set(key, value)
    },
    async delete(key: string) {
      kv.delete(key)
    },
  } as unknown as Env['OAUTH_KV']
  const send = vi.fn<NonNullable<Env['EMAIL']>['send']>(async () => {})
  f.env.EMAIL = { send }
  const register = (uri = redirect_uri) =>
    f.request(
      '/register',
      {
        client_name: 'My reader',
        redirect_uris: [uri],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
      },
      '',
      { 'Content-Type': 'application/json', Origin: 'https://client.example' },
    )
  let cookie = ''
  const visit = async (path: string, form?: Record<string, string>) => {
    const res = await worker.fetch(
      new Request(new URL(path, origin), {
        method: form ? 'POST' : 'GET',
        headers: { Cookie: cookie },
        body: form ? new URLSearchParams(form) : undefined,
      }),
      f.env,
    )
    cookie = res.headers.get('Set-Cookie')?.split(';')[0] ?? cookie
    return res
  }
  const auth = (client_id: string, extra = {}) =>
    visit(
      '/authorize?' +
        new URLSearchParams({
          client_id,
          redirect_uri,
          code_challenge,
          code_challenge_method: 'S256',
          response_type: 'code',
          state: 'saved',
          resource: origin + '/mcp',
          ...extra,
        }),
    )
  const hidden = (html: string) => html.match(/name="token" value="([^"]+)"/)![1]
  async function emailLink(client_id: string, email = 'Reader@Example.org') {
    const start = await auth(client_id)
    const html = await start.text()
    expect(start.status, html).toBe(200)
    const posted = await visit('/authorize', { token: hidden(html), email })
    expect(posted.status).toBe(200)
    return send.mock.calls.at(-1)![0].text!.match(/https:\/\/\S+/)![0]
  }
  async function approve(id: string, email?: string, decision = 'allow') {
    const link = await emailLink(id, email)
    expect((await f.request(link.slice(origin.length))).status).toBe(400)
    const page = await (await visit(link)).text()
    expect(page).toContain('Connect My reader to Pressline')
    expect((await visit(link)).status).toBe(400)
    const form = { token: hidden(page), decision }
    const result = await visit('/consent', form)
    expect(result.status).toBe(303)
    expect((await visit('/consent', form)).status).toBe(400)
    const location = new URL(result.headers.get('location')!)
    expect(location.searchParams.get('state')).toBe('saved')
    return location.searchParams
  }
  return { ...f, send, register, visit, auth, approve, emailLink }
}

it('advertises discovery and restricts registration callbacks', async () => {
  const { db, visit, register } = setup()
  for (const suffix of ['', '/mcp']) {
    expect(
      await (await visit('/.well-known/oauth-protected-resource' + suffix)).json(),
    ).toMatchObject({ resource: origin + '/mcp', authorization_servers: [origin] })
  }
  expect(await (await visit('/.well-known/oauth-authorization-server')).json()).toMatchObject({
    issuer: origin,
    authorization_endpoint: origin + '/authorize',
    token_endpoint: origin + '/token',
    registration_endpoint: origin + '/register',
    code_challenge_methods_supported: ['S256'],
  })
  for (const uri of [
    redirect_uri,
    'http://localhost:8080/cb',
    'http://[::1]/cb',
    'https://example.org/cb',
    'cursor://anysphere.cursor-mcp/oauth/callback',
  ]) {
    const res = await register(uri)
    expect(res.status, await res.text()).toBe(201)
  }
  for (const uri of [
    'http://example.org',
    'https://example.org/#fragment',
    'other://callback',
    'http://127.0.0.2/cb',
  ])
    expect((await register(uri)).status).toBe(400)
  db.close()
})

it('binds consent and codes to the browser, client, resource and PKCE verifier', async () => {
  const { db, auth, register, approve, visit, call, send, request } = setup()
  const { client_id } = await (await register()).json()
  for (const extra of [
    { code_challenge_method: 'plain' },
    { code_challenge: '' },
    { redirect_uri: 'https://other.org' },
    { resource: 'https://other.org' },
  ])
    expect((await auth(client_id, extra)).status).toBe(400)
  expect((await approve(client_id, undefined, 'cancel')).get('error')).toBe('access_denied')
  const exchange = (code: string, code_verifier = verifier) =>
    visit('/token', {
      client_id,
      redirect_uri,
      grant_type: 'authorization_code',
      code,
      code_verifier,
    })
  expect((await exchange((await approve(client_id)).get('code')!, 'w'.repeat(64))).status).toBe(400)
  const code = (await approve(client_id, 'reader@example.org')).get('code')!
  const tokens = await (await exchange(code)).json()
  expect(tokens).toMatchObject({
    access_token: expect.any(String),
    refresh_token: expect.any(String),
  })
  expect(await call(tokens.access_token, 'check_setup')).toHaveProperty('setup_next_step')
  const renewed = await (
    await visit('/token', {
      grant_type: 'refresh_token',
      client_id,
      refresh_token: tokens.refresh_token,
    })
  ).json()
  expect(renewed.access_token).toBeTruthy()
  expect((await request('/mcp', undefined, renewed.access_token)).status).toBe(200)
  expect((await call(renewed.access_token, 'configure')).access).toBe('preview')
  db.exec(
    "INSERT INTO subscriptions(id,user_id,active,environment,updated_ms) SELECT 'sub_fixture',id,1,'sandbox',0 FROM users",
  )
  expect((await call(renewed.access_token, 'configure')).access).toBe('preview')
  db.exec("UPDATE subscriptions SET environment='production'")
  expect((await call(renewed.access_token, 'configure')).access).toBe('paid')
  db.exec('UPDATE subscriptions SET active=0')
  expect((await call(renewed.access_token, 'configure')).access).toBe('preview')
  expect((await exchange(code)).status).toBe(400)
  expect(send.mock.calls[0][0].to).toBe('reader@example.org')
  expect(db.prepare('SELECT login_email,kindle_email FROM users').all()).toEqual([
    { login_email: 'reader@example.org', kindle_email: '' },
  ])
  db.close()
})

it('expires magic links and limits sends per address and network', async () => {
  const { db, register, emailLink, send, visit } = setup()
  const { client_id } = await (await register()).json()
  const link = await emailLink(client_id)
  db.exec('UPDATE oauth_consent SET expires_ms=0')
  expect((await visit(link)).status).toBe(400)
  for (let i = 0; i < 3; i++) await emailLink(client_id)
  expect(send).toHaveBeenCalledTimes(3)
  for (let i = 0; i < 12; i++) await emailLink(client_id, 'user' + i + '@example.com')
  expect(send).toHaveBeenCalledTimes(12)
  db.close()
})
