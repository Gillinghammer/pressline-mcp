export interface Attachment {
  filename: string
  bytes: Uint8Array
  title: string
}
export type DeliveryOptions = { kindleEmail: string } & (
  | { provider: 'agentmail'; apiKey: string; inboxId: string }
  | { provider: 'resend'; apiKey: string; from: string }
  | { provider: 'dry_run'; includeBytes?: boolean }
)

export function encodeBase64(bytes: Uint8Array) {
  let result = ''
  // Keep intermediate strings small and align chunks to base64 triples.
  for (let i = 0; i < bytes.length; i += 24576)
    result += btoa(String.fromCharCode(...bytes.subarray(i, i + 24576)))
  return result
}
export async function deliver(file: Attachment, options: DeliveryOptions) {
  const { filename, bytes, title } = file
  const metadata = { filename, size: bytes.length, provider: options.provider }
  if (options.provider === 'dry_run')
    return { ...metadata, ...(options.includeBytes ? { bytes } : {}), messageId: undefined }
  const common = {
    to: [options.kindleEmail],
    subject: title.replace(/[\r\n]/g, ' '),
    text: 'Your Pressline edition is attached.',
  }
  const attachment = { filename, content: encodeBase64(bytes) }
  const agent = options.provider === 'agentmail'
  const response = await fetch(
    agent
      ? 'https://api.agentmail.to/v0/inboxes/' +
          encodeURIComponent(options.inboxId) +
          '/messages/send'
      : 'https://api.resend.com/emails',
    {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + options.apiKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(
        agent
          ? {
              ...common,
              attachments: [
                {
                  ...attachment,
                  content_type: filename.toLowerCase().endsWith('.pdf')
                    ? 'application/pdf'
                    : 'application/epub+zip',
                },
              ],
            }
          : { ...common, from: options.from, attachments: [attachment] },
      ),
      signal: AbortSignal.timeout(30000),
    },
  )
  if (!response.ok)
    throw new Error(options.provider + ' delivery failed (HTTP ' + response.status + ')')
  const data = (await response.json().catch(() => null)) as {
    id?: string
    message_id?: string
  } | null
  return { ...metadata, messageId: data?.id ?? data?.message_id }
}
