/** Cloudflare Email Sending binding. String content is sent as is, so pass binary files as bytes. */
export interface EmailSender {
  send(message: {
    to: string | string[]
    from: { email: string; name: string } | string
    subject: string
    text?: string
    html?: string
    attachments?: Array<{
      content: string | ArrayBuffer | ArrayBufferView
      filename: string
      type: string
      disposition: 'attachment' | 'inline'
    }>
  }): Promise<{ messageId?: string } | void>
}

export interface Env {
  DB: D1Database
  EMAIL?: EmailSender
  FROM_EMAIL?: string
  FROM_NAME?: string
  TEST_RECIPIENT_ALLOWLIST?: string
  AGENTMAIL_API_KEY?: string
  AGENTMAIL_INBOX_ID?: string
  RESEND_API_KEY?: string
  RESEND_FROM_EMAIL?: string
  /** Only the exact value 'production' takes real payments. Anything else is test mode. */
  POLAR_ENV?: string
  POLAR_LIVE_PRODUCT_ID?: string
  POLAR_LIVE_CHECKOUT_LINK?: string
  POLAR_LIVE_WEBHOOK_SECRET?: string
  POLAR_SANDBOX_PRODUCT_ID?: string
  POLAR_SANDBOX_CHECKOUT_LINK?: string
  POLAR_SANDBOX_WEBHOOK_SECRET?: string
  X_PIXEL_ID?: string
  X_LEAD_EVENT_ID?: string
  X_PURCHASE_EVENT_ID?: string
  /** Keys the hashes in rate limit counters and verification codes. */
  HASH_SECRET?: string
  /** Bearer token for /api/admin. */
  ADMIN_TOKEN?: string
  /** Most emails the whole service sends in one UTC day. */
  DAILY_SEND_LIMIT?: string
  RATE_IP?: RateLimiter
  RATE_KEY?: RateLimiter
}

export interface RateLimiter {
  limit(options: { key: string }): Promise<{ success: boolean }>
}

/** preview builds editions only, paid sends to a verified Kindle, operator sends to test inboxes. */
export type Access = 'preview' | 'paid' | 'operator'

export interface User {
  id: string
  kindle_email: string
  mode: 'live' | 'test'
  billing_env: 'sandbox' | 'production'
  access: Access
}

/** An error whose message is safe to show the caller. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message)
  }
}

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}
