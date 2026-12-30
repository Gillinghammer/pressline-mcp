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
