import { z } from 'zod'
import { checkoutPlan, price, selling, subscribeStep } from './billing.js'
import { HttpError, type Env, type User } from './env.js'
import { DAY, take, previewTestLimit } from './limits.js'

const settings =
  "Open Amazon's Manage Your Content and Devices, choose Preferences, then scroll to Personal Document Settings. https://www.amazon.com/hz/mycd/myx#/home/settings/pdoc"
const askAddress =
  'Ask for the Kindle email under Send-to-Kindle E-Mail Settings. Amazon lists one address for each device, so ask for the one next to their Kindle, not a phone or tablet. Save it with setup_kindle.'
const approve = (sender: string) =>
  `Ask the reader to add ${sender} to the Approved Personal Document E-mail List. Once they confirm, call setup_kindle with confirmed_amazon_approval set to true.`
const askArrival =
  'Ask if Welcome to Pressline arrived on the Kindle. Only after the reader says yes, call setup_kindle with arrived set to true.'

export function instructions(env: Env, sender: string) {
  // Some clients only show the start of this, so the price comes first.
  const cost = selling(env)
    ? `Setup and a test book are free. Sending anything else needs a subscription, ${price}. Say so when setup starts. `
    : ''
  return `${cost}If setup is unfinished, call check_setup and follow its next step. Share this link for both Amazon steps. ${settings} ${askAddress} ${approve(sender)} Call send_test_book to send a short test book. ${askArrival}${selling(env) ? ' Then follow the next step to subscribe. Do not say Pressline can send until setup_complete is true.' : ''}`
}

export const kindleEmail = z.email().max(254).toLowerCase()
export const isKindle = (email: string) => /@(?:free\.)?kindle\.com$/i.test(email)
export const isTestInbox = (email: string, env: Env) =>
  (env.TEST_RECIPIENT_ALLOWLIST ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean)
    .includes(email.toLowerCase())

export const emptyInput = z.strictObject({})
export const checkoutInput = z.strictObject({ plan: checkoutPlan })
const setupInput = z.strictObject({
  kindle_email: kindleEmail.optional(),
  confirmed_amazon_approval: z.boolean().optional(),
  arrived: z.boolean().optional(),
})
const tool = (name: string, description: string, schema: z.ZodType) => ({
  name,
  description,
  inputSchema: z.toJSONSchema(schema, { target: 'draft-7', io: 'input' }),
})
export const onboardingTools = [
  tool('check_setup', 'Check Kindle setup and see what to do next.', emptyInput),
  tool(
    'setup_kindle',
    'Save the Send-to-Kindle address or record what the reader confirmed. Set arrived to true only if they received the test book.',
    setupInput,
  ),
  tool(
    'send_test_book',
    'Send a short welcome book to the saved Kindle after the reader approves the sender at Amazon.',
    emptyInput,
  ),
  tool(
    'start_checkout',
    `Get a link to subscribe for ${price}. The reader chooses whether to pay.`,
    checkoutInput,
  ),
]

export function allowedTestRecipient(env: Env, user: User) {
  const email = user.kindle_email
  if (user.access === 'operator') return isTestInbox(email, env)
  return isKindle(email) || (user.access === 'preview' && isTestInbox(email, env))
}

export async function setupState(env: Env, user: User, sender: string) {
  const email = user.kindle_email
  const row = email
    ? await env.DB.prepare(
        `SELECT approved_at,test_sent_at,verified_at,preview_tests
          FROM users u LEFT JOIN recipients r ON r.user_id=u.id AND r.email=?
          WHERE u.id=?`,
      )
        .bind(email, user.id)
        .first<{
          preview_tests: number
          approved_at: string | null
          test_sent_at: string | null
          verified_at: string | null
        }>()
    : null
  const verified = !!row?.verified_at
  const approved = !!row?.approved_at || verified
  const sent = !!row?.test_sent_at
  const valid = allowedTestRecipient(env, user)
  let next = null
  if (!valid)
    next =
      user.access === 'operator'
        ? 'Save an allowed test inbox with setup_kindle.'
        : `${askAddress} ${settings}`
  else if (!approved) next = `${approve(sender)} ${settings}`
  else if (!verified && sent) next = askArrival
  else if (!verified && user.access === 'preview' && (row?.preview_tests ?? 0) >= previewTestLimit)
    next =
      'You have used all your free test books. Ask if the reader wants a subscription link from start_checkout.'
  else if (!verified) next = 'Call send_test_book to send a short test book to the saved address.'
  // A verified Kindle is not enough. Without this the assistant says that setup is done.
  else if (user.access === 'preview') next = `The Kindle works. ${subscribeStep(env, user)}`
  return {
    kindle_email: email || null,
    confirmed_amazon_approval: approved,
    test_sent: sent,
    kindle_verified: verified,
    setup_complete: next === null,
    setup_next_step: next,
  }
}

export async function saveAddress(env: Env, user: User, email?: string) {
  if (!email || email === user.kindle_email) return
  if (!(await take(env, 'address', user.id, 5, DAY)))
    throw new HttpError(429, 'You can change your address 5 times a day. Try again tomorrow.')
  await env.DB.prepare('UPDATE users SET kindle_email=? WHERE id=?').bind(email, user.id).run()
  user.kindle_email = email
}

export async function setupKindle(env: Env, user: User, args: unknown, sender: string) {
  const input = setupInput.parse(args)
  await saveAddress(env, user, input.kindle_email)
  const email = user.kindle_email
  if (input.confirmed_amazon_approval !== undefined || input.arrived !== undefined) {
    if (!allowedTestRecipient(env, user))
      throw new HttpError(400, 'Save a valid Kindle address first.')
    if (input.confirmed_amazon_approval === true) {
      await env.DB.prepare(
        `INSERT INTO recipients(user_id,email,approved_at) VALUES(?,?,CURRENT_TIMESTAMP)
        ON CONFLICT(user_id,email) DO UPDATE SET approved_at=CURRENT_TIMESTAMP`,
      )
        .bind(user.id, email)
        .run()
    } else if (input.confirmed_amazon_approval === false) {
      await env.DB.prepare(
        'UPDATE recipients SET approved_at=NULL,test_sent_at=NULL,verified_at=NULL WHERE user_id=? AND email=?',
      )
        .bind(user.id, email)
        .run()
    }
    if (input.arrived === true) {
      const row = await env.DB.prepare(
        `UPDATE recipients SET verified_at=CURRENT_TIMESTAMP,code_hash=NULL,code_expires_ms=NULL
        WHERE user_id=? AND email=? AND approved_at IS NOT NULL AND test_sent_at IS NOT NULL RETURNING email`,
      )
        .bind(user.id, email)
        .first()
      if (!row)
        throw new HttpError(400, 'Send a test book to this address before confirming it arrived.')
    } else if (input.arrived === false) {
      await env.DB.prepare(
        'UPDATE recipients SET test_sent_at=NULL WHERE user_id=? AND email=? AND verified_at IS NULL',
      )
        .bind(user.id, email)
        .run()
    }
  }
  return setupState(env, user, sender)
}
