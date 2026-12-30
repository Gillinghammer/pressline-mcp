import { Readability } from '@mozilla/readability'
import { parseHTML } from 'linkedom'
import { marked } from 'marked'
import { unprintable } from './body.js'
import { download } from './http.js'
import type { Article, ArticleInput, ImageOptions } from './types.js'

/** Extracted content is a fragment, even when an attribute in it mentions an <html> tag. */
function parse(html: string, fragment = false) {
  return parseHTML(
    !fragment && /<html[\s>]/i.test(html)
      ? html
      : '<html><head></head><body>' + html + '</body></html>',
  ).document
}

// Honor the declared charset. Older sites still publish in Shift_JIS or windows-1252.
function decode(bytes: Uint8Array, contentType: string) {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 2048))
  const charset =
    /charset=["']?([\w-]+)/i.exec(contentType)?.[1] ??
    /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]
  try {
    return new TextDecoder(charset ?? 'utf-8').decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

function resolve(value: string | null | undefined, base?: string) {
  if (!value?.trim()) return
  try {
    const url = new URL(value, base)
    if (/^https?:$/.test(url.protocol) && !url.username && !url.password) return url.href
  } catch {
    /* Unusable article link */
  }
}

function normalize(article: Omit<Article, 'images' | 'headings'>, fragment = false): Article {
  const { body } = parse(article.html, fragment)
  body
    .querySelectorAll(
      'script,iframe,style,noscript,object,embed,form,template,nav,aside,footer,link,meta,base,source,video,audio',
    )
    .forEach((node) => node.remove())
  for (const graphic of body.querySelectorAll('svg,canvas')) {
    const description =
      graphic.querySelector('title,desc')?.textContent || graphic.getAttribute('aria-label')
    if (!article.url || (!description && !graphic.closest('figure'))) {
      graphic.replaceWith(description || '')
      continue
    }
    const link = body.ownerDocument.createElement('a')
    link.setAttribute('href', article.url)
    link.textContent = (description || 'Interactive graphic') + ' (web edition)'
    graphic.replaceWith(link)
  }
  const images = new Set<string>()
  for (const node of body.querySelectorAll('*')) {
    const tag = node.localName
    const src =
      tag === 'img' &&
      resolve(
        node.getAttribute('data-src') ||
          node.getAttribute('data-original') ||
          node.getAttribute('src'),
        article.url,
      )
    const href = node.getAttribute('href')
    for (const name of node.getAttributeNames()) {
      if (!['alt', 'title', 'id', 'colspan', 'rowspan', 'lang'].includes(name))
        node.removeAttribute(name)
    }
    if (tag === 'img') {
      if (!src) {
        node.replaceWith(node.getAttribute('alt') ?? '')
        continue
      }
      node.setAttribute('src', src)
      images.add(src)
    } else if (tag === 'a' && href) {
      const target = href.startsWith('#') ? href : resolve(href, article.url)
      if (target) node.setAttribute('href', target)
    }
  }
  const headings = Array.from(
    body.querySelectorAll('h2'),
    (h) => h.textContent?.trim() ?? '',
  ).filter(Boolean)
  const excerpt = article.excerpt || body.querySelector('p')?.textContent?.trim().slice(0, 300)
  return { ...article, excerpt, html: body.innerHTML, headings, images: [...images] }
}

export function markdownToArticle(input: ArticleInput): Article {
  return normalize({
    title: input.title,
    html: input.format === 'html' ? input.content : marked.parse(input.content, { async: false }),
    byline: input.author,
    siteName: input.source,
    url: resolve(input.sourceUrl),
  })
}

export async function extractUrl(url: string, options: ImageOptions = {}): Promise<Article> {
  const page = await download(url, 5 * 1024 * 1024, 15000, options.fetch)
  if (new TextDecoder('latin1').decode(page.bytes.subarray(0, 5)) === '%PDF-')
    throw new Error('That URL is a PDF. Download it and use send_file instead.')
  if (/^(?:image|audio|video|font)\//i.test(page.contentType))
    throw new Error('That URL is not a web page (' + page.contentType.split(';')[0] + ')')
  const doc = parse(decode(page.bytes, page.contentType))
  const meta = (name: string) =>
    doc
      .querySelector('meta[property="' + name + '"], meta[name="' + name + '"]')
      ?.getAttribute('content')
      ?.trim()
  // Readability drops a box when most of its words are links, and a caption is often just a link to
  // the source. It keeps figures, so name WordPress captions for what they are and take figures
  // out of boxes that hold nothing else to read.
  for (const box of doc.querySelectorAll('div.wp-caption')) {
    const figure = doc.createElement('figure')
    figure.append(...box.childNodes)
    for (const text of figure.querySelectorAll('p.wp-caption-text')) {
      const caption = doc.createElement('figcaption')
      caption.append(...text.childNodes)
      text.replaceWith(caption)
    }
    box.replaceWith(figure)
  }
  const words = (el: Element) => el.textContent?.replace(/\s+/g, '')
  for (const box of doc.querySelectorAll('div:has(figure)')) {
    const figures = Array.from(box.querySelectorAll('figure'))
    if (words(box) === figures.map(words).join('')) box.replaceWith(...box.childNodes)
  }
  // Linkedom has no location. Supply the final URL for Readability's relative link resolution.
  const clone = doc.cloneNode(true) as Document
  Object.defineProperties(clone, { baseURI: { value: page.url }, documentURI: { value: page.url } })
  let result: ReturnType<Readability['parse']> = null
  try {
    result = new Readability(clone).parse()
  } catch {
    /* Keep the original DOM available for malformed pages. */
  }
  const article = normalize(
    {
      title:
        meta('og:title') ||
        result?.title ||
        doc.querySelector('h1')?.textContent?.trim() ||
        doc.title ||
        page.url,
      byline: result?.byline || meta('author') || undefined,
      siteName: result?.siteName || meta('og:site_name') || new URL(page.url).hostname,
      publishedDate:
        result?.publishedTime ||
        meta('article:published_time') ||
        doc.querySelector('time')?.getAttribute('datetime') ||
        undefined,
      excerpt: result?.excerpt || meta('description') || meta('og:description') || undefined,
      url: page.url,
      html: result?.content || (doc.querySelector('article,main') ?? doc.body).innerHTML,
    },
    true,
  )
  // Pages built in the browser can arrive empty. Say so instead of sending a blank book.
  const { body } = parse(article.html, true)
  body.querySelectorAll(unprintable).forEach((node) => node.remove())
  if (!body.querySelector('img') && !body.textContent?.trim())
    throw new Error('No readable text found on that page. Use send_article with the text instead.')
  return article
}
