import { strToU8, zipSync, type Zippable } from 'fflate'
import { renderBody, webUrl } from './body.js'
import { processImage } from './images.js'
import { cover } from './cover.js'
import { declaration, numberLabel, page, styles, xml } from './layout.js'
import type { Article, Design, EpubOptions, ImageAsset } from './types.js'

type Entry = { href: string; title: string; children?: Entry[] }

function navigation(entries: Entry[], title: string, uid: string) {
  const list = (items: Entry[]): string =>
    '<ol>' +
    items
      .map(
        (item) =>
          `<li><a href="${item.href}">${xml(item.title)}</a>${item.children?.length ? list(item.children) : ''}</li>`,
      )
      .join('') +
    '</ol>'
  const nav = page(
    'Contents',
    `<nav epub:type="toc" id="toc"><h1>Contents</h1>${list(entries)}</nav>`,
  )
  let order = 0
  const points = (items: Entry[]): string =>
    items
      .map(
        (item) =>
          `<navPoint id="point-${++order}" playOrder="${order}"><navLabel><text>${xml(item.title)}</text></navLabel><content src="${item.href}"/>${points(item.children ?? [])}</navPoint>`,
      )
      .join('')
  const ncx = `${declaration}
<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">
<head><meta name="dtb:uid" content="${uid}"/><meta name="dtb:depth" content="${entries.some((e) => e.children?.length) ? 2 : 1}"/>
<meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head>
<docTitle><text>${xml(title)}</text></docTitle><navMap>${points(entries)}</navMap></ncx>`
  return { nav, ncx }
}

function readableDate(value?: string) {
  // Sites publish ISO timestamps. Keep any other wording as written.
  if (!value || !/^\d{4}-\d{2}-\d{2}(?:T|\s|$)/.test(value)) return value
  const date = new Date(value.slice(0, 10) + 'T00:00:00Z')
  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleDateString('en-US', { timeZone: 'UTC', dateStyle: 'long' })
}

async function build(articles: Article[], options: EpubOptions, design?: ImageAsset) {
  if (!articles.length) throw new Error('An edition needs at least one article')
  const { issueNumber } = options
  const daily = issueNumber !== undefined
  const title =
    options.title ||
    (daily ? 'Morning Reading' : articles.length === 1 ? articles[0].title : 'Pressline Digest')
  const date = options.date ?? new Date()
  const issue =
    options.issueLabel ||
    date.toLocaleDateString('en-US', {
      timeZone: 'UTC',
      month: 'long',
      year: 'numeric',
    })
  const bylines = [...new Set(articles.map((a) => a.byline?.trim()).filter(Boolean))]
  // Kindle shows dc:creator under the title in the library.
  const creator = bylines.length === 1 ? bylines[0]! : 'Pressline'
  const uid = 'urn:uuid:' + crypto.randomUUID()
  const contents = articles.map((article) => ({
    title: article.title,
    source:
      article.siteName || (webUrl(article.url) && new URL(article.url!).hostname) || 'Pressline',
  }))
  const sources = [...new Set(contents.map((c) => c.source))].join(' • ')
  const subtitle =
    articles.length === 1 && bylines.length ? 'By ' + bylines[0]!.replace(/^by\s+/i, '') : sources
  const files: Zippable = {
    mimetype: [strToU8('application/epub+zip'), { level: 0 }],
    'META-INF/container.xml': strToU8(`${declaration}
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
<rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`),
  }
  const manifest: string[] = []
  const spine: string[] = []
  function add(
    path: string,
    data: string | Uint8Array,
    type: string,
    properties = '',
    readingOrder = false,
  ) {
    const id =
      path === 'toc.ncx'
        ? 'ncx'
        : properties === 'cover-image'
          ? 'cover-image'
          : 'item-' + manifest.length
    files['OEBPS/' + path] = typeof data === 'string' ? strToU8(data) : data
    manifest.push(
      `<item id="${id}" href="${path}" media-type="${type}"${properties ? ' properties="' + properties + '"' : ''}/>`,
    )
    if (readingOrder) spine.push(`<itemref idref="${id}"/>`)
  }
  const chapter = (path: string, name: string, html: string) =>
    add(path, page(name, html), 'application/xhtml+xml', '', true)
  add('styles.css', styles, 'text/css')
  const count = articles.length + (articles.length === 1 ? ' article' : ' articles')
  const front = daily
    ? {
        kicker: date.toLocaleDateString('en-US', {
          timeZone: 'UTC',
          weekday: 'long',
          month: 'long',
          day: 'numeric',
        }),
        number: 'No. ' + issueNumber,
        title,
        subtitle: 'Top story: ' + articles[0].title,
        count,
      }
    : {
        kicker: articles.length === 1 ? (options.issueLabel ?? contents[0].source) : issue,
        title,
        subtitle: options.subtitle || subtitle,
        count,
      }
  const picture = await cover(front)
  if (picture) add('images/cover.jpg', picture, 'image/jpeg', 'cover-image')
  const words = [front.kicker, front.number, title, front.subtitle, count].filter(Boolean)
  chapter(
    'cover.xhtml',
    'Cover',
    picture
      ? `<img class="cover" src="images/cover.jpg" alt="${xml(words.join('. '))}"/>`
      : words.map((line) => `<p>${xml(line!)}</p>`).join(''),
  )
  if (!daily)
    chapter(
      'intro.xhtml',
      title,
      `<header><p class="source">Pressline • ${xml(issue)}</p><h1>${xml(title)}</h1>
<p>${date.toISOString().slice(0, 10)}</p><p>${xml(sources)}</p></header>
<h2>Edition note</h2><p>This offline edition aims to retain the original text, citations, and figures.
Where static images are available, dynamic graphics are adapted to grayscale figures.
Follow the links to the web editions for interactive graphics and the latest revisions.</p>`,
    )
  // Bound retained assets across the entire edition, including multi-page digests.
  const budget = { remaining: 12 * 1024 * 1024, attempts: 48 }
  const entries: Entry[] = daily ? [] : [{ href: 'intro.xhtml', title: 'Edition note' }]
  for (const [index, article] of articles.entries()) {
    const name = 'article-' + numberLabel(index + 1)
    const href = name + '.xhtml'
    const { html, headings, assets } = await renderBody(article, name, options, budget, design)
    for (const [path, asset] of assets) add(path, asset.bytes, asset.mimeType)
    const url = webUrl(article.url)
    chapter(
      href,
      article.title,
      `<article><header>
<p class="source">${xml([contents[index].source, readableDate(article.publishedDate) || issue].join(' • '))}</p>
<h1>${xml(article.title)}</h1>
${article.byline ? '<p>' + xml(article.byline) + '</p>' : ''}
${url ? '<a href="' + xml(url) + '">Read the original publication online</a>' : ''}
</header>${html}</article>`,
    )
    entries.push({
      href,
      title: article.title,
      children: headings.map((h) => ({
        href: href + '#' + h.id,
        title: h.title,
      })),
    })
  }
  const libraryTitle = daily
    ? title + ' · No. ' + issueNumber + ' · ' + date.toISOString().slice(0, 10)
    : title
  const { nav, ncx } = navigation(entries, libraryTitle, uid)
  add('nav.xhtml', nav, 'application/xhtml+xml', 'nav', daily)
  // The daily issue opens directly onto its linked contents after the cover.
  if (daily) spine.splice(1, 0, spine.pop()!)
  add('toc.ncx', ncx, 'application/x-dtbncx+xml')
  files['OEBPS/content.opf'] = strToU8(`${declaration}
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
<dc:identifier id="uid">${uid}</dc:identifier><dc:title>${xml(libraryTitle)}</dc:title><dc:language>en</dc:language><dc:creator>${xml(creator)}</dc:creator>
${picture ? '<meta name="cover" content="cover-image"/>\n' : ''}<meta property="dcterms:modified">${date.toISOString().slice(0, 19)}Z</meta>
</metadata><manifest>${manifest.join('\n')}</manifest><spine toc="ncx">${spine.join('\n')}</spine></package>`)
  return zipSync(files)
}

export function buildSingleArticleEpub(article: Article, options: EpubOptions = {}) {
  return build([article], options)
}

export function buildDigestEpub(articles: Article[], options: EpubOptions = {}) {
  return build(articles, options)
}

export async function buildDesignEpub(design: Design, options: EpubOptions = {}) {
  const image = await processImage(design.bytes, design.filename)
  if (!image) throw new Error('Invalid or unsupported design image')
  const title = design.title || options.title || design.filename
  const html = `<img alt="${xml(title)}"/>${design.notes ? '<p>' + xml(design.notes) + '</p>' : ''}`
  return build([{ title, html, headings: [], images: [] }], options, image)
}
