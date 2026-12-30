import {
  deliver,
  prepareSend,
  toolDefinitions,
  type Attachment,
  type DeliveryOptions,
} from '@pressline/core'
import { z } from 'zod'
import { json, type EmailSender, type Env, type User } from './env.js'

const tools = structuredClone(toolDefinitions)
for (const tool of tools) {
  const properties = tool.inputSchema.properties as Record<string, unknown>
  delete properties.file_path
  delete properties.save_path
  if (tool.name === 'send_file') tool.inputSchema.required = ['filename', 'base64_content']
  if (tool.name === 'configure') {
    delete properties.provider
    delete properties.from_email
  }
}

const fromEmail = (env: Env) => env.FROM_EMAIL || 'send@presslinemcp.com'

// The native binding wins. AgentMail and Resend are fallbacks for deployments without it.
export function mailer(env: Env) {
  if (env.EMAIL) {
    return {
      provider: 'cloudflare' as const,
      binding: env.EMAIL,
      from: { email: fromEmail(env), name: env.FROM_NAME || 'Pressline' },
    }
  }
  if (env.AGENTMAIL_API_KEY && env.AGENTMAIL_INBOX_ID) {
    return {
      provider: 'agentmail' as const,
      apiKey: env.AGENTMAIL_API_KEY,
      inboxId: env.AGENTMAIL_INBOX_ID,
    }
  }
  if (env.RESEND_API_KEY && env.RESEND_FROM_EMAIL) {
    return { provider: 'resend' as const, apiKey: env.RESEND_API_KEY, from: env.RESEND_FROM_EMAIL }
  }
  return null
}

// The address readers approve at Amazon. It must match the address mail is really sent from.
export function sender(env: Env) {
  const provider = mailer(env)
  if (provider?.provider === 'agentmail') return provider.inboxId
  if (provider?.provider === 'resend') return provider.from
  return fromEmail(env)
}

// Any valid address works for previews. Real sends also need to pass canReceive.
export const kindleEmail = z.email().max(254).toLowerCase()

const isKindle = (email: string) => /@(?:free\.)?kindle\.com$/i.test(email)

function canReceive(email: string, env: Env) {
  const allowed = (env.TEST_RECIPIENT_ALLOWLIST ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
  return isKindle(email) || allowed.includes(email.toLowerCase())
}

export function kindleNote(email: string, env: Env) {
  if (isKindle(email)) return undefined
  return canReceive(email, env)
    ? `${email} is an approved test inbox, so editions will go to that inbox and not to a Kindle. To read on your Kindle, use the address ending in @kindle.com from your Amazon document settings.`
    : `${email} is not an @kindle.com or @free.kindle.com address, so it only works for dry_run previews. To receive editions, use the address ending in @kindle.com from your Amazon document settings.`
}

class ToolError extends Error {}

type CloudflareOptions = {
  provider: 'cloudflare'
  kindleEmail: string
  binding: EmailSender
  from: { email: string; name: string }
}

async function deliverNative(file: Attachment, options: CloudflareOptions) {
  const { filename, bytes, title } = file
  try {
    const sent = await options.binding.send({
      to: options.kindleEmail,
      from: options.from,
      subject: title.replace(/[\r\n]/g, ' '),
      text: 'Your Pressline edition is attached.',
      html: '<p>Your Pressline edition is attached.</p>',
      attachments: [
        {
          content: bytes,
          filename,
          type: /\.pdf$/i.test(filename) ? 'application/pdf' : 'application/epub+zip',
          disposition: 'attachment',
        },
      ],
    })
    return {
      filename,
      size: bytes.length,
      provider: options.provider,
      messageId: sent?.messageId,
    }
  } catch (error) {
    // Cloudflare puts a stable code such as E_CONTENT_TOO_LARGE on service errors.
    console.error(error)
    const code = (error as { code?: unknown } | null)?.code
    throw new ToolError(
      `cloudflare delivery failed (${typeof code === 'string' ? code : 'unknown error'})`,
    )
  }
}

// Core errors describe the document, download or provider status, so agents can act on them.
async function prepareAndDeliver(
  name: string,
  args: Record<string, unknown>,
  options: DeliveryOptions | CloudflareOptions,
) {
  try {
    const file = await prepareSend(name, args)
    const result =
      options.provider === 'cloudflare'
        ? await deliverNative(file, options)
        : await deliver(file, options)
    return { file, result }
  } catch (error) {
    if (error instanceof z.ZodError || !(error instanceof Error)) throw error
    throw new ToolError(error.message)
  }
}

async function execute(name: string, args: Record<string, unknown>, env: Env, user: User) {
  if (name === 'list_recent_sends') {
    const { limit } = z
      .strictObject({ limit: z.number().int().min(1).max(100).default(10) })
      .parse(args)
    const rows = await env.DB.prepare(
      `SELECT title,filename,size,provider,message_id,created_at
      FROM sends WHERE user_id=? ORDER BY id DESC LIMIT ?`,
    )
      .bind(user.id, limit)
      .all()
    return rows.results
  }
  const provider = mailer(env)
  if (name === 'configure') {
    const { kindle_email, show_setup_guide } = z
      .strictObject({
        kindle_email: kindleEmail.optional(),
        show_setup_guide: z.boolean().default(true),
      })
      .parse(args)
    if (kindle_email) {
      await env.DB.prepare('UPDATE users SET kindle_email=? WHERE id=?')
        .bind(kindle_email, user.id)
        .run()
    }
    const address = sender(env)
    const recipient = kindle_email ?? user.kindle_email
    return {
      kindle_email: recipient,
      note: kindleNote(recipient, env),
      mode: user.mode,
      plan: user.plan,
      provider: provider?.provider ?? 'dry_run',
      sender: address,
      setup_guide: show_setup_guide
        ? `Open Amazon Manage Your Content and Devices → Preferences → Personal Document Settings. Confirm your Send-to-Kindle address. In Approved Personal Document E-mail List, add ${address} and save.`
        : undefined,
    }
  }
  if ('file_path' in args || 'save_path' in args)
    throw new ToolError('Hosted tools cannot access local paths.')
  if (
    args.kindle_email !== undefined &&
    kindleEmail.parse(args.kindle_email) !== user.kindle_email
  ) {
    throw new ToolError('Use configure to update your Kindle address first.')
  }
  const dry = user.mode === 'test' || args.dry_run === true
  if (!dry && !canReceive(user.kindle_email, env)) {
    throw new ToolError(
      `Hosted delivery only sends to @kindle.com and @free.kindle.com addresses, and this account is set to ${user.kindle_email}. Use configure to set your Send-to-Kindle address, or set dry_run to true to preview with any address.`,
    )
  }
  if (!dry && user.plan !== 'hosted') throw new ToolError('Activate Hosted or set dry_run to true.')
  if (!dry && !provider) throw new ToolError('Mail delivery is not configured.')
  const { file, result } = await prepareAndDeliver(name, args, {
    kindleEmail: user.kindle_email,
    ...(dry || !provider ? { provider: 'dry_run' as const } : provider),
  })
  try {
    await env.DB.prepare(
      `INSERT INTO sends(user_id,title,filename,size,provider,message_id)
      VALUES(?,?,?,?,?,?)`,
    )
      .bind(
        user.id,
        file.title,
        result.filename,
        result.size,
        result.provider,
        result.messageId ?? null,
      )
      .run()
  } catch {
    // Avoid triggering an automatic duplicate email if only history storage failed.
    return { ...result, warning: 'History unavailable' }
  }
  return result
}

const envelope = z.object({
  jsonrpc: z.literal('2.0'),
  method: z.string(),
  id: z.union([z.string(), z.number().int()]).optional(),
  params: z.record(z.string(), z.unknown()).default({}),
})

export async function mcp(request: Request, user: User, env: Env) {
  if (request.method === 'GET') {
    // Stateless mode has no pending server requests. Clients may reconnect later.
    return new Response('retry: 60000\n: Pressline connected\n\n', {
      headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store' },
    })
  }
  let id: number | string | null = null
  const error = (code: number, message: string, status = 200) =>
    json({ jsonrpc: '2.0', id, error: { code, message } }, status)
  const success = (result: unknown) => json({ jsonrpc: '2.0', id, result })
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return error(-32700, 'Parse error', 400)
  }
  const parsed = envelope.safeParse(body)
  if (!parsed.success) return error(-32600, 'Invalid Request', 400)
  const { method, params } = parsed.data
  if (parsed.data.id === undefined) return new Response(null, { status: 202 })
  id = parsed.data.id
  switch (method) {
    case 'initialize': {
      const requested = params.protocolVersion
      const supported = ['2025-11-25', '2025-06-18', '2025-03-26']
      return success({
        protocolVersion:
          typeof requested === 'string' && supported.includes(requested) ? requested : supported[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: { name: 'pressline', version: '0.1.0' },
      })
    }
    case 'ping':
      return success({})
    case 'tools/list':
      return success({ tools })
    case 'tools/call': {
      const call = z
        .object({ name: z.string(), arguments: z.record(z.string(), z.unknown()).default({}) })
        .safeParse(params)
      if (!call.success || !tools.some((tool) => tool.name === call.data.name))
        return error(-32602, 'Invalid tool call')
      try {
        const result = await execute(call.data.name, call.data.arguments, env, user)
        return success({ content: [{ type: 'text', text: JSON.stringify(result) }] })
      } catch (e) {
        const text =
          e instanceof ToolError
            ? e.message
            : e instanceof z.ZodError
              ? 'Invalid arguments: ' + z.prettifyError(e)
              : 'Tool execution failed. Try again shortly.'
        if (!(e instanceof ToolError || e instanceof z.ZodError)) console.error(e)
        return success({ isError: true, content: [{ type: 'text', text }] })
      }
    }
    default:
      return error(-32601, 'Method not found')
  }
}
