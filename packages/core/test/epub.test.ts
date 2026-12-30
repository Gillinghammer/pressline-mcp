import { it, expect, vi, afterEach } from 'vitest'
import { DOMParser } from '@xmldom/xmldom'
import { strFromU8, unzipSync, unzlibSync } from 'fflate'
import { prepareSend, deliver, buildDigestEpub, markdownToArticle } from '../src/index.js'
import { coverSvg } from '../src/cover.js'
import { serifWidths } from '../src/fonts.js'
import { processImage } from '../src/images.js'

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
  const cover = strFromU8(files['OEBPS/cover.xhtml'])
  expect(cover).toContain('By Ada Lovelace')
  expect(cover).toContain('1 article')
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
  const cover = strFromU8(files['OEBPS/cover.xhtml'])
  expect(cover).toContain('Morning Reading')
  expect(cover).toContain('Wednesday, December 30')
  expect(cover).toContain('No. 37')
  expect(cover).toContain('Top story: A &amp; B')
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

// Amazon delivers a book that holds an SVG like a PDF: no cover, and text that cannot be resized.
it('never puts an SVG in a book, and gives every book a JPEG cover', async () => {
  const svg =
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 9 9"><rect width="9" height="9"/></svg>'
  const fetch = async () => new Response(svg)
  const content = 'Look.\n\n![A square](https://example.org/a.svg)'
  const story = markdownToArticle({ title: 'Shapes', content })
  const books = [
    (await prepareSend('send_article', { title: 'Shapes', content }, { fetch })).bytes,
    (await prepareSend('send_file', { filename: 'a.svg', base64_content: btoa(svg) })).bytes,
    await buildDigestEpub([story], { issueNumber: 1, fetch }),
  ]
  for (const book of books) {
    const files = unzipSync(book)
    expect(Object.keys(files).filter((path) => path.endsWith('.svg'))).toEqual([])
    expect(files['OEBPS/images/article-01-1.png']).toBeDefined()
    for (const [path, bytes] of Object.entries(files))
      if (/\.(opf|xhtml)$/.test(path)) expect(strFromU8(bytes)).not.toMatch(/svg/i)
    const cover = files['OEBPS/images/cover.jpg']
    expect([...cover.subarray(0, 3)]).toEqual([255, 216, 255])
    expect(strFromU8(files['OEBPS/content.opf'])).toContain(
      'href="images/cover.jpg" media-type="image/jpeg" properties="cover-image"',
    )
  }
})

it('draws covers for any title, and the same one each time', async () => {
  const draw = async (title: string, subtitle = '') =>
    coverSvg({ kicker: 'Pressline', title, subtitle, count: '1 article' })
  const words = (svg: string) => [...svg.matchAll(/<text[^>]*>([^<]*)/g)].map(([, text]) => text)
  expect(await draw('Moon')).toBe(await draw('Moon'))
  expect(await draw('Moon')).not.toBe(await draw('Sun'))
  for (const title of [
    'Dvořák in Łódź',
    'Price ≤ 5',
    'Cost −10%',
    'Война и мир',
    'Σωκράτης',
    'Hồ Chí Minh',
    'Low‐carbon',
  ])
    expect(words(await draw(title)).join(' ')).toContain(title)
  expect(words(await draw('Launch 🚀 day')).join(' ')).toContain('Launch day')
  // No letter is dropped in silence. A title in another alphabet leaves the picture alone.
  expect(words(await draw('午後の読書 2'))).toEqual(['', 'PRESSLINE', 'Pressline', '1 article'])
  const long = await draw('word '.repeat(90) + 'x'.repeat(200))
  expect(words(long).join(' ')).toContain('…')
  const huge = performance.now()
  await draw('a '.repeat(100_000), 'b'.repeat(200_000))
  expect(performance.now() - huge).toBeLessThan(500)
  // Every line stays inside the page, whose right margin is at 1130.
  const svg = await draw('ENVIRONMENTAL_MANAGEMENT_FRAMEWORK_AND_MORE')
  for (const [, size, text] of svg.matchAll(/<text x="66"[^>]*font-size="(\d+)"[^>]*>([^<]+)/g)) {
    const wide = Array.from(text).reduce((sum, c) => sum + serifWidths[c], 0)
    expect((wide * Number(size)) / 100).toBeLessThanOrEqual(1060)
  }
})

it('refuses drawings that would use up the memory of a Worker, and keeps thin ones', async () => {
  const svg = (inside: string, box = '0 0 90 90') =>
    new TextEncoder().encode(
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}">${inside}</svg>`,
    )
  expect(await processImage(svg('<text>a</text>'.repeat(1001)), 'a.svg')).toBeNull()
  expect(await processImage(svg('<path d="M0 0h9"/>'.repeat(10_001)), 'a.svg')).toBeNull()
  expect(await processImage(svg(`<text>${'word '.repeat(5000)}</text>`), 'a.svg')).toBeNull()
  const line = '<rect width="4000" height="1"/>'
  expect(await processImage(svg(line, '0 0 4000 1'), 'a.svg')).not.toBeNull()
  for (const box of ['0 0 4000 0.3', '0 0 90000000 1', '0 0 1.49 1.49']) {
    const { bytes } = (await processImage(svg(line, box), 'a.svg'))!
    const view = new DataView(bytes.buffer, bytes.byteOffset)
    expect(view.getUint32(16) * view.getUint32(20)).toBeLessThanOrEqual(1200 * 1600)
  }
  // Styles on the svg element reach what is inside, and a dashed line keeps its gaps unless it has
  // far more of them than a page could show.
  const ink = async (inside: string, more = '') => {
    const source = strFromU8(svg(inside)).replace('<svg', '<svg ' + more)
    const { bytes } = (await processImage(new TextEncoder().encode(source), 'a.svg'))!
    return unzlibSync(bytes.subarray(41, -16)).reduce((sum, gray) => sum + 255 - gray, 0)
  }
  const middle = '<text x="85" y="50">mmmm</text>'
  expect(await ink(middle, 'text-anchor="middle"')).toBeGreaterThan(1.3 * (await ink(middle)))
  const rule = (end: number, dash: string) =>
    ink(`<path d="M0 45H${end}" stroke="#000" stroke-width="9" stroke-dasharray="${dash}"/>`)
  const solid = await rule(90, '')
  expect((await rule(90, '5 5')) / solid).toBeCloseTo(0.5, 1)
  expect(await rule(900_000, '0.6 0.4')).toBe(solid)
  // A group that is half see-through, twice, leaves a quarter of the ink.
  const faded = '<g opacity="0.5"><g opacity="50%"><rect width="90" height="90"/></g></g>'
  const { bytes } = (await processImage(svg(faded), 'a.svg'))!
  expect(unzlibSync(bytes.subarray(41, -16))[600]).toBe(191)
  // Labels in Greek and mathematics stay different from each other.
  const drawn = await Promise.all(
    ['α', 'β', '≤', '≥', '→', '✓', '✗', '𝑥'].map((c) =>
      processImage(svg(`<text y="50">${c}</text>`), 'a.svg'),
    ),
  )
  expect(new Set(drawn.map((image) => String(image!.bytes))).size).toBe(8)
  // Other alphabets are written out below the picture instead.
  const { bytes: book } = await prepareSend('send_file', {
    filename: 'a.svg',
    base64_content: Buffer.from(svg('<text y="50">東京 5</text><text>Tokyo</text>')).toString(
      'base64',
    ),
  })
  expect(strFromU8(unzipSync(book)['OEBPS/article-01.xhtml'])).toContain(
    '<p>Labels in this picture: 東京 5</p>',
  )
})
