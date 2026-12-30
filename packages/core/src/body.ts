import { parseHTML } from 'linkedom'
import { fetchAndProcessImage } from './images.js'
import { xml } from './layout.js'
import type { Article, ImageAsset, ImageOptions } from './types.js'

export function webUrl(value?: string, base?: string) {
  if (!value) return
  try {
    const url = new URL(value, base)
    if (['http:', 'https:'].includes(url.protocol)) return url.href
  } catch {
    /* omit malformed references */
  }
}

const inline = new Set(
  'b strong i em code sub sup del s small mark kbd abbr u cite q samp var'.split(' '),
)
const blocks = new Set('h1 h2 h3 h4 h5 h6 p pre'.split(' '))
type Fragment = { html: string; block?: boolean }

// Split inline runs at each block boundary. In particular a figure must never
// be inside a paragraph or an inline link, even for loosely structured HTML.
function wrap(parts: Fragment[], tag: string, block: boolean, attrs = '') {
  const result: Fragment[] = []
  let run = ''
  function flush() {
    if (run && (!block || run.trim())) {
      result.push({ html: `<${tag}${attrs}>${run}</${tag}>`, block })
      attrs = ''
    }
    run = ''
  }
  for (const part of parts) {
    if (part.block) {
      flush()
      result.push(part)
    } else run += part.html
  }
  flush()
  return result
}

/** True for alt text that only repeats the file name, such as "Screen Shot 2015-01-21 at 12.59". */
function namesFile(alt: string, src: string) {
  const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
  let file = src.split(/[?#]/)[0].split('/').pop()!
  try {
    file = decodeURIComponent(file)
  } catch {
    /* keep the encoded name */
  }
  return plain(file).startsWith(plain(alt))
}

/** Elements a book leaves out, along with everything inside them. */
export const unprintable = 'script,style,iframe,noscript,object,embed,template,form,head,button'

export async function renderBody(
  article: Article,
  prefix: string,
  options: ImageOptions,
  budget: { remaining: number; attempts: number },
  design?: ImageAsset,
) {
  const { document } = parseHTML(`<html><body>${article.html}</body></html>`)
  const root = document.body
  root.querySelectorAll(unprintable).forEach((el) => el.remove())
  const assets = new Map<string, ImageAsset>()
  const paths = new Map<Element, string>()
  const images = Array.from(root.querySelectorAll('img')).slice(0, budget.attempts)
  for (let start = 0; start < images.length; start += 4) {
    if (!budget.remaining) break
    budget.attempts -= Math.min(4, images.length - start)
    await Promise.all(
      images.slice(start, start + 4).map(async (img, offset) => {
        const url = webUrl(
          img.getAttribute('src') || img.getAttribute('data-src') || '',
          article.url,
        )
        const asset = design ?? (url && (await fetchAndProcessImage(url, options)))
        if (!asset || asset.bytes.length > budget.remaining) return
        budget.remaining -= asset.bytes.length
        const ext = asset.mimeType.split('/')[1]
        const path = `images/${prefix}-${start + offset + 1}.${ext}`
        assets.set(path, asset)
        paths.set(img, path)
      }),
    )
  }
  // Re-key fragment targets so citations survive offline without copying
  // arbitrary or duplicate HTML IDs into the XML document.
  const targets = new Map<string, Element>()
  for (const el of root.querySelectorAll('[id]')) {
    if (!targets.has(el.id)) targets.set(el.id, el)
  }
  const links = new Map<Element, string>()
  const anchors = new Map<Element, string>()
  for (const link of root.querySelectorAll('a[href^="#"]')) {
    let fragment = link.getAttribute('href')!.slice(1)
    try {
      fragment = decodeURIComponent(fragment)
    } catch {
      continue
    }
    const target = targets.get(fragment)
    if (!target) continue
    const id = anchors.get(target) ?? 'ref-' + (anchors.size + 1)
    anchors.set(target, id)
    links.set(link, id)
  }
  const emitted = new Set<string>()
  const headings: { id: string; title: string }[] = []
  let count = 0
  function render(node: Node): Fragment[] {
    const parts = renderNode(node)
    const id = anchors.get(node as Element)
    if (id) {
      parts.unshift({ html: `<span id="${id}"></span>` })
      emitted.add(id)
    }
    return parts
  }
  function renderNode(node: Node): Fragment[] {
    if (node.nodeType === 3) return [{ html: xml(node.textContent ?? '') }]
    if (node.nodeType !== 1) return []
    const el = node as Element
    const tag = el.localName.toLowerCase()
    const text = tag === 'h2' ? el.textContent?.trim() : undefined
    const block = (html: string) => [{ html, block: true }]
    const children = () => Array.from(el.childNodes).flatMap(render)
    const inner = () =>
      children()
        .map((p) => p.html)
        .join('')
    if (tag === 'br') return [{ html: '<br/>' }]
    if (tag === 'hr') return block('<hr/>')
    if (tag === 'svg' || tag === 'canvas') {
      const desc = el.querySelector('title,desc')?.textContent || 'Interactive graphic'
      return article.url && webUrl(article.url)
        ? block(`<p><a href="${xml(article.url)}">${xml(desc)} (web edition)</a></p>`)
        : []
    }
    if (tag === 'figcaption' && el.parentElement?.querySelector('img')) return []
    if (tag === 'img') {
      const path = paths.get(el)
      const alt = el.getAttribute('alt')?.trim() || ''
      const fileName = !!alt && namesFile(alt, el.getAttribute('src') || '')
      const figcaption = el.closest('figure')?.querySelector('figcaption')
      let caption = fileName ? '' : xml(alt)
      if (figcaption?.textContent?.trim())
        caption = Array.from(figcaption.childNodes)
          .flatMap(render)
          .map((p) => p.html)
          .join('')
      if (!path) return [{ html: caption || 'Illustration' }]
      // A file name with a number in it, such as IMG_2041, says nothing about the picture.
      const description = (fileName && /\d/.test(alt) ? '' : alt) || 'Illustration'
      const labels = assets.get(path)?.labels
      return block(
        `<figure class="figure-block"><img src="${path}" alt="${xml(description)}"/>${caption && `<figcaption>Figure ${++count}: ${caption}</figcaption>`}</figure>${labels ? `<p>Labels in this picture: ${xml(labels.join(' · '))}</p>` : ''}`,
      )
    }
    if (tag === 'a') {
      if (el.parentElement?.closest('a')) return children()
      const href = links.has(el)
        ? '#' + links.get(el)
        : webUrl(el.getAttribute('href') || '', article.url)
      return href ? wrap(children(), tag, false, ` href="${xml(href)}"`) : children()
    }
    if (inline.has(tag)) return wrap(children(), tag, false)
    if (tag === 'h2' && text) {
      const id = 'section-' + (headings.length + 1)
      headings.push({ id, title: text })
      return block(`<h2 id="${id}">${xml(text)}</h2>`)
    }
    if (blocks.has(tag)) return wrap(children(), tag, true)
    if (tag === 'blockquote') return block(`<blockquote>${inner()}</blockquote>`)
    if (tag === 'ol' || tag === 'ul') {
      const items = Array.from(el.children).filter((item) => item.localName === 'li')
      return items.length
        ? block(
            `<${tag}>${items
              .map(
                (item) =>
                  `<li>${render(item)
                    .map((p) => p.html)
                    .join('')}</li>`,
              )
              .join('')}</${tag}>`,
          )
        : children()
    }
    if (tag === 'table') {
      const rows = Array.from(el.querySelectorAll('tr')).filter(
        (row) => row.closest('table') === el,
      )
      const cells = rows.map((row) =>
        Array.from(row.children).filter((cell) => ['th', 'td'].includes(cell.localName)),
      )
      const width = cells.reduce((n, row) => Math.max(n, row.length), 0)
      // Avoid quadratic padding on pathological, very ragged tables.
      if (!width || width * rows.length > 100000) return children()
      const body = cells
        .map(
          (row) =>
            '<tr>' +
            row
              .map(
                (cell) =>
                  `<${cell.localName}>${render(cell)
                    .map((p) => p.html)
                    .join('')}</${cell.localName}>`,
              )
              .join('') +
            '<td></td>'.repeat(width - row.length) +
            '</tr>',
        )
        .join('')
      const caption = el.querySelector('caption')?.textContent
      return block(
        `<table>${caption ? '<caption>' + xml(caption) + '</caption>' : ''}<tbody>${body}</tbody></table>`,
      )
    }
    if (tag === 'div' || tag === 'section') return wrap(children(), 'p', true)
    return children()
  }
  const html = wrap(Array.from(root.childNodes).flatMap(render), 'p', true)
    .map((p) => p.html)
    .join('\n')
  // Structural nodes such as table rows can be flattened during rendering.
  // Leave their link text intact and omit unresolved fragment references.
  const resolved = html.replace(/ href="#(ref-\d+)"/g, (attr, id) => (emitted.has(id) ? attr : ''))
  return { html: resolved, assets, headings }
}
