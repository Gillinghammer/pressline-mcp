import { z } from 'zod'
import { extractUrl, markdownToArticle } from './extract.js'
import { buildDesignEpub, buildDigestEpub, buildSingleArticleEpub } from './epub.js'
import type { Fetcher } from './types.js'
import type { Attachment } from './deliver.js'

const label = z.string().trim().min(1).max(500)
const url = z.httpUrl()
const output = {
  kindle_email: z.email().optional(),
  dry_run: z.boolean().optional(),
  save_path: label.optional(),
}
const article = {
  title: label,
  content: z.string().min(1).max(4000000),
  format: z.enum(['markdown', 'html']).optional(),
  source: label.optional(),
  source_url: url.optional(),
  author: label.optional(),
}
const item = z
  .object(article)
  .partial()
  .extend({ url: url.optional() })
  .refine((x) => !!x.url !== !!x.content, 'Provide either url or content')
const feedUrl = z.object({ url: url.max(2048) })
const timezone = label.refine((timeZone) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return !/^[+-]/.test(timeZone)
  } catch {
    return false
  }
}, 'Use an IANA timezone such as America/New_York')

export const schemas = {
  add_feed: feedUrl,
  remove_feed: feedUrl,
  list_feeds: z.object({}),
  set_digest_schedule: z.strictObject({
    enabled: z.boolean(),
    time: z
      .string()
      .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      .default('06:00'),
    timezone: timezone.describe('IANA timezone, for example America/New_York'),
  }),
  send_digest_now: z.object({ dry_run: z.boolean().optional() }),
  send_url: z.object({ url, title: label.optional(), ...output }),
  send_article: z.object({ ...article, ...output }),
  send_digest: z.object({
    title: label,
    subtitle: label.optional(),
    issue_label: label.optional(),
    items: z.array(item).min(1).max(30),
    ...output,
  }),
  send_file: z.object({
    file_path: label.optional(),
    base64_content: z.base64().max(34000000).optional(),
    filename: label.regex(/^[^/\\\x00-\x1f]+\.(pdf|epub|png|jpe?g|svg)$/i),
    title: label.optional(),
    notes: z.string().optional(),
    ...output,
  }),
  list_recent_sends: z.object({ limit: z.number().int().min(1).max(100).optional() }),
  configure: z.object({
    kindle_email: z.email().optional(),
    provider: z.enum(['dry_run', 'save_to_disk', 'agentmail', 'resend', 'smtp']).optional(),
    from_email: z.email().optional(),
    show_setup_guide: z.boolean().optional(),
  }),
}
export type ToolName = keyof typeof schemas
const descriptions: Record<ToolName, string> = {
  add_feed: 'Add an RSS feed, Atom feed or Substack site to your daily Kindle newspaper.',
  remove_feed: 'Remove a feed from your newspaper using its URL from list_feeds.',
  list_feeds: 'Show your newspaper feeds and delivery schedule.',
  set_digest_schedule:
    'Turn daily delivery on or off. Choose a local time in HH:MM (default 06:00) and a timezone.',
  send_digest_now:
    'Send new stories from your feeds to Kindle now. Set dry_run to true to preview without sending.',
  send_url: 'Extract a web article and send a Kindle EPUB.',
  send_article: 'Turn Markdown or HTML into a Kindle EPUB.',
  send_digest: 'Combine ordered articles into a single edition. Supply url or content per item.',
  send_file:
    'Send PDF or EPUB unchanged, or wrap PNG, JPEG or SVG as an EPUB. Supply one file input.',
  list_recent_sends: 'List recent deliveries and previews, newest first.',
  configure: 'Inspect or update settings and show Amazon sender approval instructions.',
}
export const toolDefinitions = (Object.keys(schemas) as ToolName[]).map((name) => ({
  name,
  description: descriptions[name],
  inputSchema: z.toJSONSchema(schemas[name], {
    target: 'draft-7',
    io: name === 'set_digest_schedule' ? 'input' : 'output',
  }) as Record<string, unknown>,
}))
export interface PreparedSend extends Attachment {
  dry_run?: boolean
  kindle_email?: string
  save_path?: string
}
function bookName(title: string) {
  return (
    (title
      .replace(/[^\p{L}\p{N}_-]+/gu, '-')
      .slice(0, 90)
      .replace(/^-+|-+$/g, '') || 'pressline') + '.epub'
  )
}
export async function prepareSend(
  name: string,
  args: unknown,
  options: { fetch?: Fetcher; readFile?: (path: string) => Promise<Uint8Array> } = {},
): Promise<PreparedSend> {
  const { fetch } = options
  function prepared(
    input: Pick<PreparedSend, 'dry_run' | 'save_path' | 'kindle_email'>,
    title: string,
    bytes: Uint8Array,
    filename = bookName(title),
  ) {
    const { dry_run, save_path, kindle_email } = input
    return { title, filename, bytes, dry_run, save_path, kindle_email }
  }
  switch (name) {
    case 'send_url': {
      const a = schemas.send_url.parse(args)
      const story = await extractUrl(a.url, { fetch })
      story.title = a.title ?? story.title
      return prepared(a, story.title, await buildSingleArticleEpub(story, { fetch }))
    }
    case 'send_article': {
      const a = schemas.send_article.parse(args)
      return prepared(
        a,
        a.title,
        await buildSingleArticleEpub(markdownToArticle({ ...a, sourceUrl: a.source_url }), {
          fetch,
        }),
      )
    }
    case 'send_digest': {
      const a = schemas.send_digest.parse(args)
      const stories = []
      for (const entry of a.items) {
        const story = entry.url
          ? await extractUrl(entry.url, { fetch })
          : markdownToArticle({
              ...entry,
              title: entry.title ?? 'Untitled',
              content: entry.content!,
              sourceUrl: entry.source_url,
            })
        stories.push({
          ...story,
          title: entry.title ?? story.title,
          siteName: entry.source ?? story.siteName,
          byline: entry.author ?? story.byline,
        })
      }
      return prepared(
        a,
        a.title,
        await buildDigestEpub(stories, {
          title: a.title,
          subtitle: a.subtitle,
          issueLabel: a.issue_label,
          fetch,
        }),
      )
    }
    case 'send_file': {
      const a = schemas.send_file.parse(args)
      if (!!a.file_path === !!a.base64_content)
        throw new Error('Provide exactly one of file_path or base64_content')
      const bytes = a.file_path
        ? await options.readFile?.(a.file_path)
        : Uint8Array.from(atob(a.base64_content!), (c) => c.charCodeAt(0))
      if (!bytes?.length || bytes.length > 25000000)
        throw new Error('Missing, unavailable or oversized file')
      const title = a.title ?? a.filename.replace(/\.[^.]+$/, '')
      if (/\.(pdf|epub)$/i.test(a.filename)) {
        const header = new TextDecoder().decode(bytes.subarray(0, 5))
        if (!header.startsWith(/\.pdf$/i.test(a.filename) ? '%PDF-' : 'PK\x03\x04'))
          throw new Error('File header does not match extension')
        return prepared(a, title, bytes, a.filename)
      }
      return prepared(
        a,
        title,
        await buildDesignEpub({ bytes, title, filename: a.filename, notes: a.notes }, { fetch }),
      )
    }
    default:
      throw new Error('Unknown send tool')
  }
}
