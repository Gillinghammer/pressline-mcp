import { parseHTML } from 'linkedom'
import { declaration, numberLabel, xml } from './layout.js'
import type { Article } from './types.js'

// SVG text doesn't wrap on Kindle. Estimate widths in ems, allowing extra
// space for differences between the reader's fonts and the preview fonts.
function width(value: string) {
  return Array.from(value).reduce(
    (sum, c) =>
      sum +
      (/[ ilt.,'!|:;]/.test(c)
        ? 0.34
        : /[MW@%mw]|[^ -~]/.test(c)
          ? 1.05
          : /[A-Z]/.test(c)
            ? 0.8
            : 0.58),
    0,
  )
}

function wrap(value: string, max: number, count: number) {
  const lines = ['']
  for (const word of value.trim().split(/\s+/)) {
    const last = lines.length - 1
    const next = (lines[last] + ' ' + word).trim()
    if (width(next) <= max) lines[last] = next
    else if (lines.length < count && lines[last] && width(word) <= max) lines.push(word)
    else {
      const chars = Array.from(lines[last] || word.slice(0, 200))
      while (width(chars.join('')) + 1 > max) chars.pop()
      lines[last] = chars.join('') + '…'
      break
    }
  }
  return lines
}

function summary(article: Article) {
  let copy = article.excerpt?.trim() || ''
  if (copy.length < 20) {
    const { document } = parseHTML('<html><body>' + article.html + '</body></html>')
    const paragraphs = Array.from(
      document.querySelectorAll('p'),
      (p) => p.textContent?.trim() || '',
    )
    copy = paragraphs.find((p) => p.length >= 20) || document.body.textContent?.trim() || copy
  }
  // A period before a number, as in "Dec. 16", does not end the sentence.
  return copy.replace(/\s+/g, ' ').match(/^.{40,220}?[.!?](?= (?!\d)|$)/u)?.[0] || copy
}

export function newspaperCover(title: string, date: Date, issue: number, articles: Article[]) {
  const day = date.toLocaleDateString('en-US', { dateStyle: 'full', timeZone: 'UTC' })
  const rule = (y: number, weight = 2) =>
    `<path d="M70 ${y} H1130" stroke="black" stroke-width="${weight}"/>`
  function text(value: string, y: number, size: number, bold = false, serif = false, x = 70) {
    return `<text x="${x}" y="${y}" font-family="${serif ? 'serif' : 'sans-serif'}" font-size="${size}" font-weight="${bold ? 'bold' : 'normal'}">${xml(value)}</text>`
  }
  const lead = articles[0]
  const headline = wrap(lead.title, 13, 4)
  const deck = wrap(summary(lead), 23, Math.floor((1125 - 595 - headline.length * 88) / 57) + 1)
  const source = lead.siteName || lead.byline
  const label = 'TOP STORY' + (source ? '   /   ' + source.toUpperCase() : '')
  const more = articles.slice(1, 3).map((article, i) => {
    const y = 1260 + i * 130
    return (
      text(numberLabel(i + 2), y, 36, true) +
      wrap(article.title, 23, 2)
        .map((line, j) => text(line, y + j * 48, 41, true, true, 160))
        .join('')
    )
  })
  const masthead = wrap(title, 24, 1)[0]
  return `${declaration}
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600" viewBox="0 0 1200 1600">
<rect width="1200" height="1600" fill="white"/>
${rule(56, 12)}${text(day, 123, 37, true)}${text('No. ' + issue, 123, 37, true, false, 920)}${rule(157)}
${text(masthead, 300, Math.min(126, Math.floor(1060 / width(masthead))), true, true)}
${rule(350, 8)}${rule(364)}
${text(wrap(label, 30, 1)[0], 458, 34, true)}
${headline.map((line, i) => text(line, 575 + 88 * i, 80, true, true)).join('')}
${deck.map((line, i) => text(line, 595 + headline.length * 88 + 57 * i, 45, false, true)).join('')}
${more.length ? rule(1175) + more.join('') : ''}
${rule(1485, 7)}${text('PRESSLINE', 1550, 35, true)}
${text(articles.length + (articles.length === 1 ? ' ARTICLE' : ' ARTICLES'), 1550, 35, true, false, 855)}
</svg>`
}
