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
  POLAR_ACCESS_TOKEN?: string
  POLAR_PRODUCT_ID?: string
  POLAR_WEBHOOK_SECRET?: string
  X_PIXEL_ID?: string
}

export interface User {
  id: string
  kindle_email: string
  mode: 'live' | 'test'
  plan: 'free' | 'hosted'
}

export function json(body: unknown, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}
