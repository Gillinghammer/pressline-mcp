import { z } from 'zod'
import { report, visitId } from './attribution.js'
import { json, type Env } from './env.js'
import { insertKey } from './keys.js'
import { limitBurst, readJson } from './limits.js'
import { isTestInbox, kindleEmail } from './mcp.js'

const digest = async (text: string) =>
  new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))

async function authorized(request: Request, env: Env) {
  const token = /^Bearer (\S+)$/i.exec(request.headers.get('Authorization') ?? '')?.[1]
  if (!token || !env.ADMIN_TOKEN) return false
  // Comparing digests byte by byte keeps the timing independent of the token.
  const [a, b] = await Promise.all([digest(token), digest(env.ADMIN_TOKEN)])
  return a.reduce((diff, byte, i) => diff | (byte ^ b[i]), 0) === 0
}

export async function admin(request: Request, env: Env, route: string) {
  await limitBurst(request, env, 'admin')
  if (!(await authorized(request, env))) return json({ error: 'Not found' }, 404)
  switch (route) {
    // Operator keys send real email, but only to inboxes in TEST_RECIPIENT_ALLOWLIST.
    case 'POST /api/admin/operator-keys': {
      const { kindle_email, visit_id } = z
        .strictObject({ kindle_email: kindleEmail, visit_id: visitId })
        .parse(await readJson(request))
      if (!isTestInbox(kindle_email, env))
        return json({ error: 'Address is not in TEST_RECIPIENT_ALLOWLIST' }, 400)
      const { api_key, id } = await insertKey(env, {
        kindle_email,
        mode: 'live',
        operator: true,
        visit_id,
      })
      return json({ api_key, user_id: id, kindle_email }, 201)
    }
    case 'GET /api/admin/attribution':
      return report(new URL(request.url), env)
    default:
      return json({ error: 'Not found' }, 404)
  }
}
