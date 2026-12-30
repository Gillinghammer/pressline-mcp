export function xml(value: string): string {
  return value
    .replace(/[^\x09\x0A\x0D\x20-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

export const numberLabel = (n: number) => String(n).padStart(2, '0')

export const declaration = '<?xml version="1.0" encoding="UTF-8"?>'
export function page(title: string, body: string) {
  return `${declaration}
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" lang="en" xml:lang="en">
<head><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="styles.css"/></head>
<body>${body}</body></html>`
}

export const styles = `
body { font-family: Georgia, serif; font-size: 1em; line-height: 1.5; margin: 4%; color: #111; }
h1,h2,h3,h4,h5,h6 { line-height: 1.15; break-after: avoid; }
h1 { font-size: 2em; margin: .5em 0; }
h2 { font-size: 1.45em; margin-top: 1.4em; }
p { margin: .7em 0; }
header { border-top: .22em solid; border-bottom: 1px solid; margin-bottom: 1.5em; padding-bottom: .75em; }
.source,figcaption { font: .86em/1.4 sans-serif; color: #333; }
.source { letter-spacing: .06em; text-transform: uppercase; }
a { color: inherit; text-decoration: underline; overflow-wrap: anywhere; }
blockquote { border-left: .18em solid; margin: 1em 0; padding-left: 1em; }
.figure-block { margin: 1.3em 0; page-break-inside: avoid; break-inside: avoid; }
img { display: block; max-width: 100%; height: auto; margin: 0 auto; }
.figure-block img { filter: grayscale(100%); max-height: 85vh; }
figcaption { margin-top: .45em; }
.cover { width: 100%; }
code,pre { font: .9em/1.4 monospace; white-space: pre-wrap; word-wrap: break-word; overflow-wrap: anywhere; }
pre { padding: .7em; border: 1px solid; }
pre code { font-size: 1em; }
table { width: 100%; border-collapse: collapse; font-size: .86em; overflow-wrap: anywhere; }
th,td { padding: .35em; border: 1px solid #555; text-align: left; vertical-align: top; }
th { background: #eee; }
nav li { margin: .45em 0; }
`

function fit(text: string, length: number) {
  const chars = Array.from(text.trim().replace(/\s+/g, ' '))
  return chars.length <= length ? chars.join('') : chars.slice(0, length - 1).join('') + '…'
}

export function cover(
  title: string,
  subtitle: string,
  issue: string,
  contents: { title: string; source: string }[],
) {
  const line = (y: number, width = 2) =>
    `<path d="M70 ${y} H1130" stroke="black" stroke-width="${width}"/>`
  function label(value: string, y: number, size: number, x = 70, bold = false, serif = false) {
    const width = 1130 - x
    // Some e-readers ignore SVG textLength. Fit the font itself as well.
    const units = Array.from(value).reduce(
      (sum, c) =>
        sum +
        (/[il.,'!| ]/.test(c)
          ? 0.35
          : /[MW@%]|[^ -~]/.test(c)
            ? 1.08
            : /[A-Z]/.test(c)
              ? 0.8
              : 0.62),
      0,
    )
    size = Math.min(size, Math.floor(width / Math.max(1, units)))
    return `<text x="${x}" y="${y}" font-family="${serif ? 'serif' : 'sans-serif'}" font-size="${size}" font-weight="${bold ? 'bold' : 'normal'}">${xml(value)}</text>`
  }

  const heading = fit(title, 60)
  const split =
    heading.length > 16 ? heading.lastIndexOf(' ', Math.ceil(heading.length * 0.65)) : -1
  const titleBlock =
    split > 0
      ? label(heading.slice(0, split), 265, 108, 70, true, true) +
        label(heading.slice(split + 1), 380, 108, 70, true, true)
      : label(heading, 330, 140, 70, true, true)
  const step = Math.min(180, 930 / contents.length)
  const size = Math.min(48, step * 0.36)
  const rows = contents.map((item, i) => {
    const y = 530 + step * i + step * 0.45
    return (
      label(numberLabel(i + 1), y, size, 70, true) +
      label(fit(item.title, 58), y, size, 185, true, true) +
      label(fit(item.source, 62), y + size, size * 0.63, 185)
    )
  })
  return `${declaration}
<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1600" viewBox="0 0 1200 1600">
<rect width="1200" height="1600" fill="white"/>
${line(50, 12)}${label('PRESSLINE • ' + fit(issue.toUpperCase(), 48), 115, 43, 70, true)}${line(145)}
${titleBlock}${label(fit(subtitle, 72), 460, 36)}${line(505, 7)}
${rows.join('')}
${line(1480, 7)}${label(contents.length + (contents.length === 1 ? ' ARTICLE' : ' ARTICLES') + ' / OFFLINE KINDLE EDITION', 1545, 33, 70, true)}
</svg>`
}
