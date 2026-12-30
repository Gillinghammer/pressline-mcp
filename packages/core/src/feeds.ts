import { DOMParser } from 'linkedom'
import { markdownToArticle } from './extract.js'
import { extractUrl } from './extract.js'
import { download } from './http.js'
import type { Article, Fetcher } from './types.js'

export const MAX_FEEDS = 10
const maxStories = 20
const maxStoryBytes = 400_000
const maxIssueBytes = 2_000_000
const encoder = new TextEncoder()

export function normalizeFeedUrl(input: string) {
  const url = new URL(input)
  url.hash = ''
  if (url.pathname === '/' && url.hostname.endsWith('.substack.com')) {
    url.pathname = '/feed'
    url.search = ''
  }
  return url.href
}

async function readFeed(url: string, fetcher?: Fetcher) {
  const result = await download(url, 5 * 1024 * 1024, 15000, fetcher)
  const xml = new TextDecoder().decode(result.bytes)
  return { xml, url: result.url }
}

// Custom-domain Substacks look like ordinary websites. Keep a root URL if
// it already serves XML, otherwise check /feed before saving the subscription.
export async function resolveFeedUrl(input: string, fetcher?: Fetcher) {
  const url = normalizeFeedUrl(input)
  let base = url
  try {
    const page = await readFeed(url, fetcher)
    base = page.url
    feedRoot(page.xml)
    return url
  } catch (error) {
    if (new URL(url).pathname !== '/') throw error
    // Some publications block the home page but expose a public feed.
    const feed = new URL('/feed', base).href
    feedRoot((await readFeed(feed, fetcher)).xml)
    return feed
  }
}

function child(node: Element, name: string) {
  return Array.from(node.children).find(
    (el) => el.localName === name || el.localName === 'atom:' + name,
  )
}
function field(node: Element, name: string) {
  return child(node, name)?.textContent?.trim()
}
function feedRoot(xml: string) {
  const root = new DOMParser().parseFromString(xml, 'text/xml')
    .documentElement as unknown as Element
  if (root?.localName === 'feed' || root?.localName === 'atom:feed') return root
  const channel = root?.localName === 'rss' && child(root, 'channel')
  if (!channel) throw new Error('Expected an RSS or Atom feed')
  return channel
}

interface Story {
  title: string
  source: string
  url?: string
  guid?: string
  author?: string
  timestamp: number
  content: string
}

function atomBody(el: Element | undefined) {
  if (!el) return
  if (el.getAttribute('type') === 'xhtml') return el.innerHTML
  if (el.getAttribute('type') === 'html') return el.textContent?.trim()
  return el.innerHTML.trim()
}

export function parseFeed(xml: string, base: string): Story[] {
  const root = feedRoot(xml)
  const atom = root.localName !== 'channel'
  const source = field(root, 'title')?.slice(0, 500) || new URL(base).hostname
  const stories: Story[] = []
  for (const node of root.children) {
    if (atom ? !['entry', 'atom:entry'].includes(node.localName) : node.localName !== 'item')
      continue
    const link = atom
      ? Array.from(node.children)
          .find(
            (el) =>
              ['link', 'atom:link'].includes(el.localName) &&
              (el.getAttribute('rel') || 'alternate') === 'alternate',
          )
          ?.getAttribute('href')
      : field(node, 'link')
    const url =
      link && link.length <= 2048 && URL.canParse(link, base) ? new URL(link, base).href : undefined
    const title = field(node, 'title')?.slice(0, 500) || url
    const content =
      field(node, 'content:encoded') ||
      (atom
        ? atomBody(child(node, 'content')) || atomBody(child(node, 'summary'))
        : field(node, 'description'))
    if (!title || !content || encoder.encode(content).length > maxStoryBytes) continue
    const author = child(node, 'author')
    const date =
      field(node, 'published') ||
      field(node, 'pubDate') ||
      field(node, 'updated') ||
      field(node, 'dc:date')
    stories.push({
      title,
      source,
      url,
      guid: field(node, atom ? 'id' : 'guid'),
      author: (
        field(node, 'dc:creator') ||
        (author && (field(author, 'name') || author.textContent?.trim()))
      )?.slice(0, 500),
      timestamp: Date.parse(date || ''),
      content,
    })
    if (stories.length === 200) break
  }
  return stories
}

async function identities(story: Story) {
  const keys = ['title:' + story.title.toLowerCase().replace(/\s+/g, ' ')]
  if (story.guid) keys.push('id:' + story.guid)
  if (story.url) keys.push('url:' + story.url.split('#')[0])
  // Keep the checkpoint small and avoid saving article URLs and titles in D1.
  return Promise.all(
    keys.map(async (key) => {
      const hash = await crypto.subtle.digest('SHA-256', encoder.encode(key))
      return btoa(String.fromCharCode(...new Uint8Array(hash)))
    }),
  )
}

// A feed entry that only points elsewhere: little text of its own besides link labels.
function isLinkOnly(content: string) {
  const text = content
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  if (/Article URL:/i.test(text) && /Comments URL:/i.test(text)) return true
  return text.length < 280 && /https?:\/\//.test(content)
}

export async function collectFeedArticles(
  urls: string[],
  options: { fetch?: Fetcher; since?: Date; seen?: string[]; now?: Date } = {},
) {
  if (urls.length > MAX_FEEDS) throw new Error('Too many feeds')
  const now = options.now ?? new Date()
  const seen = new Set(options.seen)
  const failed: string[] = []
  const byFeed = new Map<string, (Story & { keys: string[] })[]>()
  // Read one feed at a time and retain only a bounded set between downloads.
  for (const url of urls) {
    try {
      const page = await readFeed(normalizeFeedUrl(url), options.fetch)
      const stories = parseFeed(page.xml, page.url).filter(
        (story) =>
          !(
            story.timestamp > now.getTime() ||
            (options.since && story.timestamp <= options.since.getTime())
          ),
      )
      byFeed.set(
        url,
        await Promise.all(
          stories.map(async (story) => ({ ...story, keys: await identities(story) })),
        ),
      )
    } catch {
      failed.push(url)
    }
  }
  // Newest first across every feed, then drop repeats by guid, link or title.
  const reserved = new Set(seen)
  const ranked = [...byFeed.values()]
    .flat()
    .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0))
    .filter((story) => {
      if (story.keys.some((key) => reserved.has(key))) return false
      story.keys.forEach((key) => reserved.add(key))
      return true
    })
  for (const [url, list] of byFeed)
    byFeed.set(
      url,
      list
        .filter((story) => ranked.includes(story))
        .sort((a, b) => (b.timestamp || 0) - (a.timestamp || 0)),
    )
  // Share the issue across feeds in turn, so one busy feed cannot crowd the others out.
  const queues = urls.map((url) => byFeed.get(url) ?? [])
  const chosen: (Story & { keys: string[] })[] = []
  for (let round = 0; chosen.length < maxStories; round++) {
    let added = false
    for (const queue of queues) {
      if (round >= queue.length || chosen.length >= maxStories) continue
      chosen.push(queue[round])
      added = true
    }
    if (!added) break
  }
  const articles: Article[] = []
  let total = 0
  for (const story of chosen) {
    let article = markdownToArticle({
      title: story.title,
      source: story.source,
      author: story.author,
      sourceUrl: story.url,
      content: story.content,
      format: 'html',
    })
    // Link feeds such as Hacker News carry only a link and a comment count. Read the linked page.
    if (story.url && story.url !== story.guid && isLinkOnly(story.content)) {
      try {
        const full = await extractUrl(story.url, { fetch: options.fetch })
        if (full.html.replace(/<[^>]+>/g, ' ').trim().length > 200)
          article = {
            ...full,
            title: story.title,
            siteName: story.source,
            byline: story.author ?? full.byline,
            url: story.url,
          }
      } catch {
        /* Keep the feed's own text when the linked page cannot be read. */
      }
    }
    const size = encoder.encode(article.html).length
    if (!article.html.trim() || total + size > maxIssueBytes) continue
    total += size
    if (Number.isFinite(story.timestamp))
      article.publishedDate = new Date(story.timestamp).toISOString()
    articles.push(article)
    story.keys.forEach((key) => seen.add(key))
  }
  return { articles, seen: Array.from(seen).slice(-600), failed }
}

function localClock(now: Date, timeZone: string) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
  }).formatToParts(now)
  const { year, month, day, hour, minute } = Object.fromEntries(parts.map((p) => [p.type, p.value]))
  return { date: [year, month, day].join('-'), minutes: Number(hour) * 60 + Number(minute) }
}

export function digestLocalDate(now: Date, timezone: string) {
  return localClock(now, timezone).date
}

export function isDigestDue(
  schedule: { enabled: boolean; time: string; timezone: string },
  now: Date,
  lastDate?: string | null,
) {
  if (!schedule.enabled) return false
  const { date, minutes } = localClock(now, schedule.timezone)
  const [hour, minute] = schedule.time.split(':').map(Number)
  // An hourly trigger can fall after midnight or on a half-hour offset.
  const elapsed = (minutes - hour * 60 - minute + 1440) % 1440
  return elapsed < 60 && lastDate !== date
}
