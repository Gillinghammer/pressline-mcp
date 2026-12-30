import { expect, test, vi } from 'vitest'
import {
  collectFeedArticles,
  digestLocalDate,
  isDigestDue,
  normalizeFeedUrl,
  resolveFeedUrl,
  schemas,
  toolDefinitions,
} from '../src/index.js'

const source = 'https://example.org/feed'
const rss = (items: string) =>
  '<rss version="2.0"><channel><title>The Daily</title>' + items + '</channel></rss>'
const item = (id: string, title = id, link = id, date = '', body = 'Summary') =>
  `<item><guid>${id}</guid><link>/${link}</link><title>${title}</title>
    <pubDate>${date}</pubDate><description>${body}</description></item>`

test('RSS uses encoded HTML before description and cleans article bodies', async () => {
  const xml = rss(
    `<item><title>Arts &amp; Culture</title><description>Short</description>
    <content:encoded><![CDATA[<p>Long story</p><script>danger</script><img src="/a.jpg">]]></content:encoded>
    <link>https://example.org/post</link><dc:creator>J. Doe</dc:creator></item>` + item('two'),
  )
  const { articles } = await collectFeedArticles([source], { fetch: async () => new Response(xml) })
  expect(articles[0]).toMatchObject({
    title: 'Arts & Culture',
    siteName: 'The Daily',
    byline: 'J. Doe',
    images: ['https://example.org/a.jpg'],
    excerpt: 'Long story',
  })
  expect(articles[0].html).not.toMatch(/danger|Short/)
  expect(articles[1].html).toEqual('Summary')
})

test('Atom resolves alternate links and reads HTML summaries and XHTML content', async () => {
  const xml = `<feed xmlns="http://www.w3.org/2005/Atom"><title>World</title>
    <entry><id>tag:example:1</id><title>Today</title><author><name>Jane</name></author>
    <link rel="self" href="entry.xml"/><link href="/today"/>
    <summary type="html">&lt;p&gt;A story&lt;/p&gt;</summary></entry>
    <entry><title>Yesterday</title><content type="xhtml"><div><p>Another story</p></div></content></entry></feed>`
  const { articles } = await collectFeedArticles([source], { fetch: async () => new Response(xml) })
  expect(articles[0]).toMatchObject({
    url: 'https://example.org/today',
    byline: 'Jane',
    excerpt: 'A story',
  })
  expect(articles[1].excerpt).toEqual('Another story')
})

test('Substack roots become feed URLs and root feeds stay intact', async () => {
  expect(normalizeFeedUrl('https://x.substack.com/?utm_source=test')).toBe(
    'https://x.substack.com/feed',
  )
  const fetch = vi.fn(
    async (url: string) => new Response(url.endsWith('/feed') ? rss('') : '<html>Welcome</html>'),
  )
  expect(await resolveFeedUrl('https://example.org', fetch)).toBe(source)
  expect(fetch).toHaveBeenCalledTimes(2)
  expect(await resolveFeedUrl('https://example.org', async () => new Response(rss('')))).toBe(
    'https://example.org/',
  )
  await expect(resolveFeedUrl('http://localhost', fetch)).rejects.toThrow(/public/)
})

test('newest stories win, deduplicating by any guid, link or title across feeds and issues', async () => {
  const options = {
    now: new Date('2026-06-05'),
    since: new Date('2026-06-01'),
    fetch: async (url: string) =>
      new Response(
        url === source
          ? rss(
              item('old', 'a', 'a', '2026-06-01') +
                item('future', 'b', 'b', '2026-06-06') +
                item('shared', 'duplicate') +
                item('c', 'duplicate url', 'same') +
                item('d', 'TITLE') +
                item('undated'),
            )
          : rss(item('shared', 'Title', 'same', '2026-06-04')),
      ),
  }
  const urls = [source, 'https://example.org/feed2']
  const { articles, seen } = await collectFeedArticles(urls, options)
  expect(articles.map((a) => a.title).sort()).toEqual(['Title', 'undated'])
  expect((await collectFeedArticles(urls, { ...options, seen })).articles).toEqual([])
})

test('limits count and total size, and isolates failed feeds', async () => {
  const collect = (text: string) =>
    collectFeedArticles([source, 'https://example.org/bad'], {
      fetch: async (url) =>
        new Response(
          url === source
            ? rss(
                Array.from({ length: text.length > 1000 ? 8 : 22 }, (_, i) =>
                  item(String(i), undefined, undefined, '', text),
                ).join(''),
              )
            : 'not a feed',
        ),
    })
  const result = await collect('News')
  expect(result.articles).toHaveLength(20)
  expect(result.failed).toEqual(['https://example.org/bad'])
  expect((await collect('X'.repeat(350000))).articles).toHaveLength(5)
})

test('local schedule checks account for timezone, fractional offsets and repeated hours', () => {
  const schedule = schemas.set_digest_schedule.parse({
    enabled: true,
    timezone: 'America/New_York',
  })
  expect(schedule.time).toBe('06:00')
  expect(
    toolDefinitions.find((tool) => tool.name === 'set_digest_schedule')?.inputSchema.required,
  ).toEqual(['enabled', 'timezone'])
  expect(isDigestDue(schedule, new Date('2026-07-01T10:00Z'))).toBe(true)
  expect(isDigestDue(schedule, new Date('2026-01-01T10:00Z'))).toBe(false)
  expect(isDigestDue({ ...schedule, enabled: false }, new Date('2026-01-01T11:00Z'))).toBe(false)
  expect(
    isDigestDue({ ...schedule, time: '01:00' }, new Date('2026-11-01T06:00Z'), '2026-11-01'),
  ).toBe(false)
  expect(digestLocalDate(new Date('2026-06-04T01:00Z'), schedule.timezone)).toBe('2026-06-03')
  expect(
    isDigestDue({ ...schedule, timezone: 'Asia/Kathmandu' }, new Date('2026-07-01T01:00Z')),
  ).toBe(true)
  expect(
    isDigestDue({ ...schedule, timezone: 'UTC', time: '23:45' }, new Date('2026-07-01T00:00Z')),
  ).toBe(true)
  expect(schemas.set_digest_schedule.safeParse({ ...schedule, time: '25:99' }).success).toBe(false)
  expect(
    schemas.set_digest_schedule.safeParse({ ...schedule, timezone: 'Mars/Phobos' }).success,
  ).toBe(false)
})

test('all five newspaper tools have input schemas and descriptions', () => {
  for (const name of [
    'add_feed',
    'remove_feed',
    'list_feeds',
    'set_digest_schedule',
    'send_digest_now',
  ]) {
    expect(toolDefinitions.find((tool) => tool.name === name)).toMatchObject({
      description: expect.any(String),
      inputSchema: { type: 'object' },
    })
  }
})
