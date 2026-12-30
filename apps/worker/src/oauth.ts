import {
  OAuthAuthorizationServer,
  AuthorizationError,
  authorizationErrorRedirect,
  type AuthRequest,
} from '@cloudflare/workers-oauth-provider'
import { consent } from './consent.js'
import { json, type Env } from './env.js'
import { limitBurst, limitDaily } from './limits.js'

export interface Grant {
  request: AuthRequest
  client_name: string
  redirect_uri: string
}

function allowedRedirect(value: unknown) {
  if (typeof value !== 'string' || !URL.canParse(value)) return false
  const url = new URL(value)
  return (
    url.protocol === 'https:' ||
    (url.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)) ||
    value === 'cursor://anysphere.cursor-mcp/oauth/callback'
  )
}

function server(issuer: string) {
  const resource = issuer + '/mcp'
  return new OAuthAuthorizationServer<Env>({
    issuer,
    resources: [resource],
    defaultResource: resource,
    tokenEndpoint: '/token',
    clientRegistrationEndpoint: '/register',
    clientIdMetadataDocumentEnabled: false,
    allowPrivateUseRedirectUris: true,
    clientRegistrationCallback({ clientMetadata }) {
      const uris = clientMetadata.redirect_uris
      if (!Array.isArray(uris) || !uris.every(allowedRedirect))
        return { code: 'invalid_redirect_uri', description: 'Unsupported redirect URI' }
    },
    accessTokenTTL: 3600,
    refreshTokenTTL: 90 * 86400,
  })
}

export async function authorizeEmail(env: Env, grant: Grant, email: string, allow: boolean) {
  const { request } = grant
  let location: string
  if (!allow) location = authorizationErrorRedirect(request, 'access_denied')
  else {
    const row = await env.DB.prepare(
      `INSERT INTO users(id,login_email,kindle_email) VALUES(?,?,'')
      ON CONFLICT(login_email) DO UPDATE SET login_email=excluded.login_email RETURNING id`,
    )
      .bind(crypto.randomUUID(), email.toLowerCase())
      .first<{ id: string }>()
    const result = await server(request.issuer!).getOAuthApi(env).completeAuthorization({
      request,
      userId: row!.id,
      metadata: {},
      props: {},
      scope: request.scope,
      revokeExistingGrants: false,
    })
    location = result.redirectTo
  }
  return new Response(null, {
    status: 303,
    headers: { Location: location, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  })
}

export async function oauthUser(origin: string, token: string, env: Env) {
  const validated = await server(origin).validateToken(origin + '/mcp', token, env)
  return validated?.userId
}

const metadata = '/.well-known/oauth-protected-resource'
export async function oauth(request: Request, env: Env, ctx: ExecutionContext) {
  const { pathname, origin } = new URL(request.url)
  if (pathname === metadata || pathname === metadata + '/mcp') {
    return Response.json(
      {
        resource: origin + '/mcp',
        authorization_servers: [origin],
        bearer_methods_supported: ['header'],
      },
      { headers: { 'Access-Control-Allow-Origin': '*' } },
    )
  }
  if (['/.well-known/oauth-authorization-server', '/register', '/token'].includes(pathname)) {
    if (request.method === 'POST') {
      await limitBurst(request, env, pathname)
      if (pathname === '/register') await limitDaily(request, env, 'register', 200)
    }
    return server(origin).fetch(request, env, ctx)
  }
  if (!['/authorize', '/magic', '/consent'].includes(pathname)) return
  if (request.method === 'GET' && pathname === '/authorize') {
    await limitBurst(request, env, 'authorize')
    const api = server(origin).getOAuthApi(env)
    try {
      const auth = await api.parseAuthRequest(request)
      if (
        !allowedRedirect(auth.redirectUri) ||
        auth.codeChallengeMethod !== 'S256' ||
        !auth.codeChallenge?.match(/^[\w-]{43}$/)
      )
        return json({ error: 'invalid_request' }, 400)
      const client = await api.lookupClient(auth.clientId)
      return consent(request, env, {
        request: auth,
        client_name: client?.clientName || 'this app',
        redirect_uri: auth.redirectUri,
      })
    } catch (error) {
      if (error instanceof AuthorizationError) return json({ error: error.code }, 400)
      throw error
    }
  }
  const source = request.headers.get('Origin')
  if (request.method === 'POST' && source && source !== origin)
    return json({ error: 'Origin not allowed' }, 403)
  if (request.method === (pathname === '/magic' ? 'GET' : 'POST')) return consent(request, env)
  return json({ error: 'Method not allowed' }, 405)
}
