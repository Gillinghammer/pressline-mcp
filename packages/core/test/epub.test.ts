import { it, expect, vi, afterEach } from 'vitest'
import { DOMParser } from '@xmldom/xmldom'
import { strFromU8, unzipSync } from 'fflate'
import { prepareSend, deliver, buildDigestEpub, markdownToArticle } from '../src/index.js'

const first = { title: 'A & B', content: '## First & last\n\n2 < 3 & 4\n\n`a < b`' }
const second = {
  title: 'Second',
  format: 'html',
  content:
    '<script>alert(1)</script><h2>Notes</h2><p>Text<br>More<hr><a href="javascript:bad()">link</a>',
}
for (const [name, args] of [
  ['send_article', first],
  ['send_digest', { title: 'Roundup', items: [first, second] }],
] as const) {
  it(name + ' writes ordered, parseable XML with nested navigation', async () => {
    const { bytes } = await prepareSend(name, args)
    const view = new DataView(bytes.buffer, bytes.byteOffset)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    expect(view.getUint16(8, true)).toBe(0)
    expect(strFromU8(bytes.slice(30, 58))).toBe('mimetypeapplication/epub+zip')
    const files = unzipSync(bytes)
    for (const [path, data] of Object.entries(files)) {
      if (!/\.(xml|xhtml|opf|ncx|svg)$/.test(path)) continue
      const xml = strFromU8(data)
      expect(xml).not.toMatch(/<script|javascript:/)
      new DOMParser({
        onError: (_, msg) => {
          throw Error(path + msg)
        },
      }).parseFromString(xml, 'application/xml')
    }
    const nav = strFromU8(files['OEBPS/nav.xhtml'])
    expect(nav).toContain('article-01.xhtml#')
    if (name === 'send_digest') expect(nav).toContain('article-02.xhtml#')
  })
}
afterEach(() => vi.unstubAllGlobals())
it('sends provider-specific base64 payloads and skips dry runs', async () => {
  const mock = vi.fn(async (_url: string, _init: RequestInit) =>
    Response.json({ message_id: 'test' }),
  )
  vi.stubGlobal('fetch', mock)
  const file = { title: 'A', bytes: new Uint8Array([1, 2]), filename: 'a.pdf' }
  const base = { kindleEmail: 'test@kindle.com', apiKey: 'secret' }
  expect((await deliver(file, { ...base, provider: 'dry_run', includeBytes: true })).bytes).toEqual(
    file.bytes,
  )
  expect(mock).not.toHaveBeenCalled()
  await deliver(file, { ...base, provider: 'agentmail', inboxId: 'inbox' })
  await deliver(file, { ...base, provider: 'resend', from: 'test@example.org' })
  const [agent, resend] = mock.mock.calls.map(([, init]) => JSON.parse(String(init.body)))
  expect(agent.attachments[0]).toEqual({
    filename: 'a.pdf',
    content_type: 'application/pdf',
    content: 'AQI=',
  })
  expect(resend.attachments[0]).toEqual({ filename: 'a.pdf', content: 'AQI=' })
})

it.each([
  ['report.pdf', '%PDF-1.7'],
  ['book.epub', 'PK\x03\x04book'],
])('passes through %s byte-for-byte', async (filename, data) => {
  const file = await prepareSend('send_file', { filename, base64_content: btoa(data) })
  expect(strFromU8(file.bytes)).toBe(data)
  expect(file.filename).toBe(filename)
})

it('keeps a static design and escapes the notes', async () => {
  const file = await prepareSend('send_file', {
    filename: 'grid.svg',
    base64_content: btoa(
      '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="60" height="60"/></svg>',
    ),
    notes: 'A & B',
  })
  const chapter = strFromU8(unzipSync(file.bytes)['OEBPS/article-01.xhtml'])
  expect(chapter).toContain('figure-block')
  expect(chapter).toContain('A &amp; B')
})

it('credits the author and describes a single article on the cover', async () => {
  const { bytes } = await prepareSend('send_article', { ...first, author: 'Ada Lovelace' })
  const files = unzipSync(bytes)
  expect(strFromU8(files['OEBPS/content.opf'])).toContain('<dc:creator>Ada Lovelace</dc:creator>')
  const cover = strFromU8(files['OEBPS/images/cover.svg'])
  expect(cover).toContain('By Ada Lovelace')
  expect(cover).toContain('1 ARTICLE /')
})

it('opens a daily issue with a dated lead story, then linked contents and articles', async () => {
  const lead = markdownToArticle({ title: 'A & B', content: 'New science & research.' })
  const next = markdownToArticle({ title: 'Second', content: 'Another story.' })
  const files = unzipSync(
    await buildDigestEpub([lead, next], {
      date: new Date('2026-12-30T00:00:00Z'),
      issueNumber: 37,
    }),
  )
  const svg = strFromU8(files['OEBPS/images/cover.svg'])
  expect(svg).toContain('Morning Reading')
  expect(svg).toContain('December 30, 2026')
  expect(svg).toContain('No. 37')
  expect(svg).toContain('A &amp; B')
  expect(svg).toContain('New science &amp; research.')
  const opf = new DOMParser().parseFromString(
    strFromU8(files['OEBPS/content.opf']),
    'application/xml',
  )
  const manifest = Array.from(opf.getElementsByTagName('item'))
  const spine = Array.from(opf.getElementsByTagName('itemref'), (ref) =>
    manifest
      .find((item) => item.getAttribute('id') === ref.getAttribute('idref'))
      ?.getAttribute('href'),
  )
  expect(spine).toEqual(['cover.xhtml', 'nav.xhtml', 'article-01.xhtml', 'article-02.xhtml'])
  expect(strFromU8(files['OEBPS/nav.xhtml'])).toContain('article-02.xhtml')
})

it('does not end the lead story summary at a shortened month', async () => {
  const lead = markdownToArticle({
    title: 'Snow',
    content: 'Snow covers the shore of the big lake in this Dec. 16 photo. More follows.',
  })
  const files = unzipSync(await buildDigestEpub([lead], { issueNumber: 1 }))
  const words = strFromU8(files['OEBPS/images/cover.svg']).replace(/<[^>]*>/g, ' ')
  expect(words.replace(/\s+/g, ' ')).toContain('Dec. 16 photo. ')
  expect(words).not.toContain('More')
})
