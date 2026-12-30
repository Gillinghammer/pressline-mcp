import { expect, test, vi } from 'vitest'
import { strFromU8, unzipSync, unzlibSync } from 'fflate'
import { extractUrl, markdownToArticle } from '../src/extract.js'
import { fetchAndProcessImage, processImage } from '../src/images.js'
import { prepareSend } from '../src/tools.js'

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))
const pixel = fromBase64(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DQAAAEgQGALFXOsAAAAABJRU5ErkJggg==',
)
// Two frames of 3 by 2 pixels. The first is red, green, blue, then white, white, red.
const animation = fromBase64(
  'R0lGODlhAwACAIEAAP8AAAD/AAAA/////yH5BAQKAAAALAAAAAADAAIAAAgJAAEEEDBgAICAACH5BAQKAAAALAAAAAADAAIAAAgJAAcICAAggICAADs=',
)

test('URL extraction resolves links against the final page and retains metadata', async () => {
  const page =
    '<html><head><meta name="author" content="Someone"><meta property="og:site_name" content="News">' +
    '<title>Story</title><meta property="article:published_time" content="2026-12-30"></head>' +
    '<body><article><h2>Key facts</h2><p>' +
    'Lots of interesting things. '.repeat(30) +
    '<a href="../a">cite</a><img src="/a.png"></p></article></body></html>'
  const article = await extractUrl('https://example.org', {
    fetch: async (url) =>
      url.endsWith('/story')
        ? new Response(page)
        : Response.redirect('https://news.example.org/posts/story'),
  })
  expect(article).toMatchObject({
    title: 'Story',
    byline: 'Someone',
    siteName: 'News',
    publishedDate: '2026-12-30',
    headings: ['Key facts'],
    images: ['https://news.example.org/a.png'],
  })
  expect(article.html).toContain('https://news.example.org/a"')
})

test('raw HTML strips active content and keeps section names', () => {
  const article = markdownToArticle({
    title: 'Example',
    format: 'html',
    content:
      '<h2>A &amp; B</h2><p onclick="alert()">text<a href="javascript:alert()">more</a></p><script>danger</script>',
  })
  expect(article.headings).toEqual(['A & B'])
  expect(article.html).not.toMatch(/alert|script|danger/)
})

test('redirects to local addresses, failed requests and oversized images are skipped', async () => {
  const fetch = vi.fn(async () => Response.redirect('https://127.0.0.1/path'))
  expect(await fetchAndProcessImage('https://example.org', { fetch })).toBeNull()
  expect(fetch).toHaveBeenCalledTimes(1)
  for (const response of [
    new Response('missing', { status: 404 }),
    new Response(new Uint8Array(3145729)),
  ]) {
    expect(
      await fetchAndProcessImage('https://example.org', { fetch: async () => response }),
    ).toBeNull()
  }
})

test('PNG conversion preserves alpha and computes luminance', async () => {
  const image = (await processImage(pixel, '../test.jpg'))!
  expect(image.filename).toBe('test.png')
  expect(image.bytes[25]).toBe(4)
  expect([...unzlibSync(image.bytes.subarray(41, -16))]).toEqual([0, 76, 128])
})

test('a GIF becomes a gray PNG of its first frame', async () => {
  const scanlines = async (gif: Uint8Array) => [
    ...unzlibSync((await processImage(gif, 'moving.gif'))!.bytes.subarray(41, -16)),
  ]
  expect(await scanlines(animation)).toEqual([0, 76, 150, 29, 0, 255, 255, 76])
  // Nine rows, each 10 lighter than the last, stored out of order.
  const interlaced =
    'R0lGODdhAQAJAIMAAAAAAAoKChQUFB4eHigoKDIyMjw8PEZGRlBQUAAAAAAAAAAAAAAAAAAAAAAAAAAAACwAAAAAAQAJAAAIDQABBBAwgEABAwcQBAQAOw=='
  expect((await scanlines(fromBase64(interlaced))).filter((_, i) => i % 2)).toEqual([
    0, 10, 20, 30, 40, 50, 60, 70, 80,
  ])
  expect(await processImage(animation.subarray(0, 30), 'cut.gif')).toBeNull()
})

test('a post keeps every picture, with alt text and without file names as captions', async () => {
  // Modeled on waitbutwhy.com and on Substack. Both link each picture, and a caption can be only a link.
  const text = '<p>' + 'One sentence of a long post. '.repeat(20) + '</p>'
  const page = `<html><head><title>Post</title></head><body><article>${text}
    <p><a href="/up/Edge1.png"><img src="/up/Edge1.png" srcset="/up/Edge1-300x213.png 300w" alt="Edge1"></a></p>${text}
    <p><img src="data:image/png;base64,AA" data-src="/up/lazy.png" alt="Two lines that cross in 1990"></p>${text}
    <div id="attachment_1" class="wp-caption"><a href="/up/photo_634x330.jpg"><img src="/up/photo_634x330.jpg" alt="photo_634x330"></a><p class="wp-caption-text">Credit: A Person</p></div>${text}
    <div id="attachment_2" class="wp-caption"><a href="/up/gif"><img src="/up/gif" alt=""></a><p class="wp-caption-text"><a href="https://source.example.org/">Source</a></p></div>${text}
    <div class="captioned-image-container"><figure><a class="image-link" href="/up/chart.png"><div class="image2-inset"><picture><source type="image/webp" srcset="/up/chart.webp"><img src="/up/chart.png" alt=""></picture></div></a><figcaption class="image-caption"><a href="https://source.example.org/">A chart by someone else</a></figcaption></figure></div>${text}
    <div class="gallery"><figure><img src="/up/left.png" alt="Left"><figcaption><a href="https://source.example.org/">One</a></figcaption></figure><figure><img src="/up/right.png" alt="Right"><figcaption><a href="https://source.example.org/">Two</a></figcaption></figure></div>${text}
    </article></body></html>`
  const jpeg = new Uint8Array(20)
  jpeg.set([255, 216, 255])
  jpeg.set([255, 217], 18)
  const fetch = async (url: string) =>
    new Response(
      url.endsWith('.png')
        ? pixel
        : url.endsWith('.jpg')
          ? jpeg
          : url.endsWith('gif')
            ? animation
            : page,
    )
  const book = await prepareSend('send_url', { url: 'https://example.org/post' }, { fetch })
  const files = unzipSync(book.bytes)
  const chapter = strFromU8(files['OEBPS/article-01.xhtml'])
  const pictures = [...chapter.matchAll(/<img src="([^"]*)" alt="([^"]*)"\/>/g)]
  expect(pictures.map(([, src, alt]) => [src, alt])).toEqual([
    ['images/article-01-1.png', 'Illustration'],
    ['images/article-01-2.png', 'Two lines that cross in 1990'],
    ['images/article-01-3.jpeg', 'Illustration'],
    ['images/article-01-4.png', 'Illustration'],
    ['images/article-01-5.png', 'Illustration'],
    ['images/article-01-6.png', 'Left'],
    ['images/article-01-7.png', 'Right'],
  ])
  const manifest = strFromU8(files['OEBPS/content.opf'])
  for (const [, src] of pictures) {
    expect(files['OEBPS/' + src].length).toBeGreaterThan(0)
    expect(manifest).toContain(`href="${src}"`)
  }
  expect([...chapter.matchAll(/<figcaption>(.*?)<\/figcaption>/g)].map(([, text]) => text)).toEqual(
    [
      'Figure 1: Two lines that cross in 1990',
      'Figure 2: Credit: A Person',
      'Figure 3: <a href="https://source.example.org/">Source</a>',
      'Figure 4: <a href="https://source.example.org/">A chart by someone else</a>',
      'Figure 5: <a href="https://source.example.org/">One</a>',
      'Figure 6: <a href="https://source.example.org/">Two</a>',
    ],
  )
})

test('an SVG becomes a gray PNG, using only its static geometry and text', async () => {
  const svg =
    '<svg onload="evil()" viewBox="0 0 100 100"><script>evil()</script><image href="external"/>' +
    '<rect width="50" height="100" fill="#f00"/><text x="60" y="50">A &amp; B</text></svg>'
  const result = (await processImage(new TextEncoder().encode(svg), 'x.svg'))!
  expect(result).toMatchObject({ mimeType: 'image/png', filename: 'x.png' })
  const view = new DataView(result.bytes.buffer, result.bytes.byteOffset)
  expect([view.getUint32(16), view.getUint32(20)]).toEqual([1200, 1200])
  const rows = unzlibSync(result.bytes.subarray(41, -16))
  const row = (y: number) => rows.subarray(y * 1201 + 1, (y + 1) * 1201)
  // Red is dark gray, the empty half is white, and the label left ink.
  expect([row(10)[10], row(10)[1100]]).toEqual([76, 255])
  expect(Math.min(...row(540).subarray(700))).toBeLessThan(60)
  const empty = '<svg xmlns="http://www.w3.org/2000/svg"><script>evil()</script></svg>'
  expect(await processImage(new TextEncoder().encode(empty), 'x.svg')).toBeNull()
})

test('interactive graphics retain descriptive links to the web edition', () => {
  const article = markdownToArticle({
    title: 'Chart',
    format: 'html',
    sourceUrl: 'https://example.org/charts',
    content: '<figure><canvas aria-label="Prices"></canvas></figure>',
  })
  expect(article.html).toContain('href="https://example.org/charts"')
  expect(article.html).toContain('Prices (web edition)')
})

test('URL extraction honors the page charset and refuses files that are not web pages', async () => {
  const latin = Uint8Array.from(
    '<html><body><article><p>caf\xe9</p></article></body></html>',
    (c) => c.charCodeAt(0),
  )
  const respond = (body: BodyInit, type: string) => ({
    fetch: async () => new Response(body, { headers: { 'Content-Type': type } }),
  })
  const article = await extractUrl(
    'https://example.org',
    respond(latin, 'text/html; charset=iso-8859-1'),
  )
  expect(article.html).toContain('café')
  await expect(
    extractUrl('https://example.org/a.pdf', respond('%PDF-1.7', 'application/pdf')),
  ).rejects.toThrow('send_file')
  await expect(extractUrl('https://example.org/a', respond('x', 'image/png'))).rejects.toThrow(
    'not a web page',
  )
})

test('keeps articles that mention an html tag and refuses pages without text', async () => {
  const serve = (html: string) => ({ fetch: async () => new Response(html) }) as never
  const text = '<p>' + 'A paragraph about markup. '.repeat(20) + '</p>'
  const page = `<!DOCTYPE html><!-- note --><html><head><title>Markup</title></head><body><article><div data-mw='{"code":"<html lang>"}'>${text}</div></article></body></html>`
  const story = await extractUrl('https://example.org/markup', serve(page))
  expect(story.html).toContain('A paragraph about markup.')
  for (const shell of [
    '<html><head><title>App</title></head><body><div id="root"></div></body></html>',
    '<head><title>App</title></head><body><div id="root"></div></body>',
    '<html><head><title>App</title></head><body><button><img src="/go.png">Start</button></body></html>',
  ])
    await expect(extractUrl('https://example.org/app', serve(shell))).rejects.toThrow('No readable')
  const late = `<!doctype html><script src="/s.js"></script><html><head><title>Late</title></head><body>${text}</body></html>`
  expect((await extractUrl('https://example.org/late', serve(late))).title).toBe('Late')
})
