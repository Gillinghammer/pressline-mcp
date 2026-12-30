import { buildDigestEpub } from './epub.js'
import { schemas, type PreparedSend } from './tools.js'
import {
  collectFeedArticles,
  digestLocalDate,
  isDigestDue,
  MAX_FEEDS,
  normalizeFeedUrl,
  resolveFeedUrl,
} from './feeds.js'

export function emptyNewspaper() {
  return {
    feeds: [] as string[],
    schedule: { enabled: false, time: '06:00', timezone: 'UTC' },
    issue: 0,
    lastSent: '',
    seen: [] as string[],
  }
}
export type Newspaper = ReturnType<typeof emptyNewspaper>

export function newspaperDue(state: Newspaper, now: Date) {
  const last = state.lastSent
    ? digestLocalDate(new Date(state.lastSent), state.schedule.timezone)
    : null
  return state.feeds.length > 0 && isDigestDue(state.schedule, now, last)
}

export async function manageNewspaper(state: Newspaper, name: string, args: unknown) {
  switch (name) {
    case 'add_feed': {
      const { url } = schemas.add_feed.parse(args)
      const feed = await resolveFeedUrl(url)
      if (!state.feeds.includes(feed)) {
        if (state.feeds.length >= MAX_FEEDS)
          throw new Error('You can follow up to ' + MAX_FEEDS + ' feeds.')
        state.feeds.push(feed)
      }
      break
    }
    case 'remove_feed': {
      const url = normalizeFeedUrl(schemas.remove_feed.parse(args).url)
      const target =
        !state.feeds.includes(url) && new URL(url).pathname === '/'
          ? new URL('/feed', url).href
          : url
      state.feeds = state.feeds.filter((feed) => feed !== target)
      break
    }
    case 'set_digest_schedule':
      state.schedule = schemas.set_digest_schedule.parse(args)
      break
    case 'list_feeds':
      schemas.list_feeds.parse(args)
      break
    default:
      throw new Error('Unknown feed tool')
  }
  const { feeds, schedule, issue, lastSent } = state
  return { feeds, schedule, issue, lastSent }
}

// Return the checkpoint separately. Only successful deliveries consume stories.
export async function prepareNewspaper(state: Newspaper, args: unknown, now: Date) {
  const { dry_run } = schemas.send_digest_now.parse(args)
  if (!state.feeds.length) throw new Error('Add a feed with add_feed first.')
  const date = digestLocalDate(now, state.schedule.timezone)
  const { articles, seen, failed } = await collectFeedArticles(state.feeds, {
    since: state.lastSent ? new Date(state.lastSent) : undefined,
    seen: state.seen,
    now,
  })
  if (failed.length === state.feeds.length)
    throw new Error('Could not read any feeds. Try again later.')
  if (!articles.length) return { message: 'No new stories.', failed }
  const issue = state.issue + 1
  const bytes = await buildDigestEpub(articles, {
    issueNumber: issue,
    date: new Date(date + 'T00:00:00Z'),
  })
  if (bytes.length > 25000000) throw new Error('This issue exceeds 25 MB.')
  const file: PreparedSend = {
    title: 'Morning Reading · ' + date + ' · No. ' + issue,
    filename: 'Morning-Reading-' + date + '-' + issue + '.epub',
    bytes,
    dry_run,
  }
  return { file, failed, next: { ...state, issue, lastSent: now.toISOString(), seen } }
}
