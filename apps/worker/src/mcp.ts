import {
  deliver,
  prepareSend,
  manageNewspaper,
  newspaperDue,
  prepareNewspaper,
  toolDefinitions,
  type Attachment,
  type DeliveryOptions,
} from '@pressline/core'
import { withNewspaper, sendDue } from './newspapers.js'
import { z } from 'zod'
import { note } from './attribution.js'
import { checkout, checkoutPlan, subscribeStep } from './billing.js'
import { HttpError, json, type EmailSender, type Env, type User } from './env.js'
import {
  accountLimits,
  bodyLimit,
  DAY,
  network,
  readText,
  reservePreviewTest,
  reserveSend,
  take,
} from './limits.js'
import { checkCode, issueCode, isVerified } from './verify.js'
import {
  allowedTestRecipient,
  checkoutInput,
  emptyInput,
  instructions,
  isKindle,
  isTestInbox,
  kindleEmail,
  onboardingTools,
  saveAddress,
  setupKindle,
  setupState,
} from './onboarding.js'

export { isTestInbox, kindleEmail }

type Tool = (typeof toolDefinitions)[number] | (typeof onboardingTools)[number]
const tools: (Tool & { annotations?: { readOnlyHint: true } })[] = [
  ...structuredClone(toolDefinitions),
  ...onboardingTools,
]
for (const tool of tools) {
  // Assistants can run these without asking the reader to approve each one.
  if (['check_setup', 'list_feeds', 'list_recent_sends'].includes(tool.name))
    tool.annotations = { readOnlyHint: true }
  const properties = tool.inputSchema.properties as Record<string, unknown>
  delete properties.file_path
  delete properties.save_path
  if (tool.name === 'send_file') tool.inputSchema.required = ['filename', 'base64_content']
  if (tool.name === 'configure') {
    delete properties.provider
    delete properties.from_email
    properties.send_verification_code = {
      type: 'boolean',
      description:
        'Email a 6 digit code to the Kindle address, to confirm it before the first send.',
    }
    properties.plan = {
      type: 'string',
      enum: ['month', 'year'],
      description: 'For start_checkout, pay $5 per month (default) or $50 per year.',
    }
    properties.start_checkout = {
      type: 'boolean',
      description: 'Return a link where the user can subscribe this key.',
    }
    properties.verification_code = {
      type: 'string',
      description: 'The 6 digit code that arrived on the Kindle.',
    }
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

export function kindleNote(email: string) {
  return !email || isKindle(email)
    ? undefined
    : `${email} is not an @kindle.com or @free.kindle.com address, so it only works for dry_run previews. To receive editions, use the address ending in @kindle.com from your Amazon document settings.`
}

/** Says why this account cannot email its current address, or returns null when it can. */
async function refusal(env: Env, user: User) {
  const email = user.kindle_email
  if (!email) return 'Save your Send-to-Kindle address with setup_kindle first.'
  if (user.access === 'operator')
    return isTestInbox(email, env)
      ? null
      : 'Operator keys only send to inboxes in TEST_RECIPIENT_ALLOWLIST.'
  if (user.access !== 'paid') return subscribeStep(env, user)
  if (!isKindle(email))
    return `Hosted delivery only sends to @kindle.com and @free.kindle.com addresses, and this account is set to ${email}. Use configure to set your Send-to-Kindle address, or set dry_run to true to preview with any address.`
  if (!(await isVerified(env, user.id, email)))
    return `Confirm that ${email} is your Kindle first. Call check_setup for the next step. For a 6 digit code instead, approve ${sender(env)} at Amazon, call configure with send_verification_code set to true, then call configure with the verification_code that arrives on the Kindle.`
  return null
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
async function readable<T>(work: () => Promise<T>) {
  try {
    return await work()
  } catch (error) {
    if (error instanceof z.ZodError || error instanceof HttpError || !(error instanceof Error))
      throw error
    throw new ToolError(error.message)
  }
}

const deliverFile = (file: Attachment, options: DeliveryOptions | CloudflareOptions) =>
  readable<Sent>(() =>
    options.provider === 'cloudflare' ? deliverNative(file, options) : deliver(file, options),
  )

type Sent = { filename: string; size: number; provider: string; messageId?: string }

async function checkoutLink(env: Env, user: User, plan: 'month' | 'year') {
  const url = await checkout(env, user, plan)
  await note(env, user.id, 'checkout')
  // Replaces the usual next step, which would offer a second link.
  return {
    checkout_url: url,
    setup_next_step:
      user.access === 'operator'
        ? 'This is a test checkout. It does not change what this key can send.'
        : 'Share this link. When the reader says they have paid, call check_setup. The payment went through when subscribed is true. It can take a minute, so if it is false, wait and check again. Do not give them a second link.',
  }
}

async function execute(
  name: string,
  args: Record<string, unknown>,
  env: Env,
  user: User,
  net: string,
  scheduledAt?: Date,
) {
  if (name === 'check_setup') {
    emptyInput.parse(args)
    return setupState(env, user, sender(env))
  }
  if (name === 'setup_kindle') return setupKindle(env, user, args, sender(env))
  if (name === 'start_checkout') {
    const { plan } = checkoutInput.parse(args)
    return checkoutLink(env, user, plan)
  }
  if (['add_feed', 'remove_feed', 'list_feeds', 'set_digest_schedule'].includes(name)) {
    if (name === 'add_feed' && !(await take(env, 'feed', user.id, 30, DAY)))
      throw new ToolError('This key can add feeds 30 times a day.')
    // The hourly job skips accounts that cannot send, so say so now instead of missing every issue.
    if (name === 'set_digest_schedule' && args.enabled === true) {
      const refused = await refusal(env, user)
      if (refused)
        throw new ToolError(
          'Nothing was changed. Daily issues only go out from an account that can send. ' + refused,
        )
    }
    return withNewspaper(env, user.id, async (state, save) => {
      const result = await readable(() => manageNewspaper(state, name, args))
      if (name !== 'list_feeds') await save(state)
      return result
    })
  }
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
    const input = z
      .strictObject({
        kindle_email: kindleEmail.optional(),
        show_setup_guide: z.boolean().default(true),
        send_verification_code: z.boolean().default(false),
        start_checkout: z.boolean().default(false),
        plan: checkoutPlan,
        verification_code: z
          .string()
          .trim()
          .regex(/^\d{6}$/, 'The code has 6 digits')
          .optional(),
      })
      .parse(args)
    await saveAddress(env, user, input.kindle_email)
    const recipient = user.kindle_email
    if (
      input.verification_code &&
      !(await checkCode(env, user, recipient, input.verification_code))
    ) {
      throw new ToolError(
        'That code is wrong or has expired. A code works for one hour and allows 5 tries. Call configure with send_verification_code set to true for a new one.',
      )
    }
    const verified = await isVerified(env, user.id, recipient)
    const link = input.start_checkout ? await checkoutLink(env, user, input.plan) : undefined
    const address = sender(env)
    let verification: string | undefined
    if (input.send_verification_code && !verified) {
      // Only paid and operator keys can trigger this email, and only to an address they may use.
      const allowed =
        user.access === 'paid'
          ? isKindle(recipient)
          : user.access === 'operator' && isTestInbox(recipient, env)
      if (!allowed) throw new ToolError((await refusal(env, user)) ?? 'This key cannot send email.')
      if (!provider) throw new ToolError('Mail delivery is not configured.')
      const file = await issueCode(env, user, recipient)
      if (typeof file === 'string') throw new ToolError(file)
      await deliverFile(file, { kindleEmail: recipient, ...provider })
      verification = `A 6 digit code is on its way to ${recipient}. Amazon only delivers it if ${address} is an approved sender. It works for one hour.`
    }
    return {
      kindle_email: recipient,
      kindle_verified: verified,
      ...link,
      verification,
      note: kindleNote(recipient),
      mode: user.mode,
      access: user.access,
      sending:
        link && user.access !== 'operator'
          ? 'Off until the payment goes through.'
          : ((await refusal(env, user)) ?? 'ready'),
      provider: provider?.provider ?? 'dry_run',
      sender: address,
      setup_guide: input.show_setup_guide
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
  const testBook = name === 'send_test_book'
  const dry = !testBook && (user.mode === 'test' || args.dry_run === true)
  if (testBook) {
    emptyInput.parse(args)
    const state = await setupState(env, user, sender(env))
    if (!allowedTestRecipient(env, user) || !state.confirmed_amazon_approval)
      throw new ToolError(state.setup_next_step!)
    if (!provider) throw new ToolError('Mail delivery is not configured.')
  } else if (!dry) {
    const refused = await refusal(env, user)
    if (refused)
      throw new ToolError(
        user.access === 'preview'
          ? 'Nothing was sent. ' + refused + ' To build a preview, set dry_run to true.'
          : refused,
      )
    if (!provider) throw new ToolError('Mail delivery is not configured.')
  }
  const { builds } = accountLimits[user.access]
  if (!(await take(env, 'build', user.id, builds, DAY)))
    throw new ToolError(
      `This key can build ${builds} editions a day. The limit resets at 00:00 UTC.`,
    )
  // Counted by network too, so making more preview keys does not raise the limit.
  if (user.access === 'preview' && !(await take(env, 'build-net', net, 60, DAY)))
    throw new ToolError(
      'Your network has reached its daily limit for previews. It resets at 00:00 UTC.',
    )
  if (testBook) {
    const file = await readable(() =>
      prepareSend('send_article', {
        title: 'Welcome to Pressline',
        author: 'Pressline',
        content:
          'Hello from Pressline! If you can read this on your Kindle, your test book made it. Tell your assistant it arrived. Happy reading!',
      }),
    )
    return dispatch(env, user, args, false, file, true)
  }
  if (name === 'send_digest_now') {
    return withNewspaper(env, user.id, async (state, save) => {
      const now = scheduledAt ?? new Date()
      if (scheduledAt && !newspaperDue(state, now)) return
      const edition = await readable(() => prepareNewspaper(state, args, now))
      if (!edition.file) return edition
      const result = await dispatch(env, user, args, dry, edition.file)
      if (!dry) await save(edition.next)
      return { ...result, issue: edition.next.issue, failed: edition.failed }
    })
  }
  return dispatch(env, user, args, dry, await readable(() => prepareSend(name, args)))
}

export async function runScheduled(env: Env, now: Date) {
  await sendDue(env, now, (user) => execute('send_digest_now', {}, env, user, '', now))
}

async function dispatch(
  env: Env,
  user: User,
  args: Record<string, unknown>,
  dry: boolean,
  file: Attachment,
  testBook = false,
) {
  const provider = mailer(env)
  if (!dry) {
    const refused =
      testBook && user.access === 'preview'
        ? await reservePreviewTest(env, user.id, user.kindle_email)
        : await reserveSend(env, user.id, user.access, user.kindle_email)
    if (refused) throw new ToolError(refused)
  }
  const sent = await deliverFile(file, {
    kindleEmail: user.kindle_email,
    ...(dry || !provider ? { provider: 'dry_run' as const } : provider),
  })
  if (!dry) await note(env, user.id, 'first_send')
  // Agents that did not ask for a preview need to know that nothing was sent.
  const result =
    dry && args.dry_run !== true
      ? { ...sent, note: 'Preview only. Nothing was emailed. ' + subscribeStep(env, user) }
      : sent
  try {
    if (testBook)
      await env.DB.prepare(
        `UPDATE recipients SET test_sent_at=CURRENT_TIMESTAMP
      WHERE user_id=? AND email=?`,
      )
        .bind(user.id, user.kindle_email)
        .run()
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
  const limit = user.access === 'preview' ? bodyLimit.preview : bodyLimit.sending
  try {
    body = JSON.parse(await readText(request, limit))
  } catch (e) {
    if (e instanceof HttpError) return error(-32600, e.message, e.status)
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
        instructions: instructions(env, sender(env)),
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
      // Keep the original result if the optional setup hint cannot be read after delivery.
      const hint = async () => {
        try {
          return (await setupState(env, user, sender(env))).setup_next_step
        } catch {
          return null
        }
      }
      try {
        const result = await execute(
          call.data.name,
          call.data.arguments,
          env,
          user,
          network(request),
        )
        const next = result && 'setup_next_step' in result ? null : await hint()
        const array = Array.isArray(result)
        const value = next && !array ? { ...result, setup_next_step: next } : result
        const content = [{ type: 'text', text: JSON.stringify(value) }]
        if (next && array) content.push({ type: 'text', text: next })
        return success({ content })
      } catch (e) {
        const text =
          e instanceof ToolError || e instanceof HttpError
            ? e.message
            : e instanceof z.ZodError
              ? 'Invalid arguments: ' + z.prettifyError(e)
              : 'Tool execution failed. Try again shortly.'
        if (!(e instanceof ToolError || e instanceof HttpError || e instanceof z.ZodError))
          console.error(e)
        const next = await hint()
        const content = [{ type: 'text', text }]
        if (next && !text.includes(next)) content.push({ type: 'text', text: next })
        return success({ isError: true, content })
      }
    }
    default:
      return error(-32601, 'Method not found')
  }
}
