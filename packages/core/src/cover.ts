import { xml } from './layout.js'
import { svgToJpeg, textWidth } from './raster.js'

const [width, height] = [1200, 1600]
const serif = 'font-family="Libre Caslon Condensed SemiBold" font-weight="600"'
const sans = 'font-family="Libre Franklin SemiBold" font-weight="600"'

export interface CoverText {
  kicker: string
  number?: string
  title: string
  subtitle?: string
  count: string
}

/** The same words always give the same numbers, so a book sent twice keeps its cover. */
function random(seed: string) {
  let state = 2166136261
  for (const c of seed) state = Math.imul(state ^ c.codePointAt(0)!, 16777619)
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** The text with only letters the fonts have, or nothing if that would drop some. */
function drawable(text = '') {
  const known = /[ -~¡-ÿŒœı–—‘’‚“”„•…‹›€™]/
  // Letters with a stroke have no plain letter inside for Unicode to find.
  const plain: Record<string, string> = { ł: 'l', Ł: 'L', đ: 'd', Đ: 'D', ħ: 'h', Ħ: 'H' }
  const kept = Array.from(text.normalize('NFC').replace(/\s+/g, ' ').trim(), (c) =>
    known.test(c) ? c : (plain[c] ?? c).normalize('NFKD').replace(/\p{M}/gu, ''),
  ).filter((c) => !/[\p{L}\p{N}]/u.test(c) || Array.from(c).every((part) => known.test(part)))
  const letters = (value: string) => value.normalize('NFKD').match(/[\p{L}\p{N}]/gu)?.length ?? 0
  const result = kept.filter((c) => Array.from(c).every((part) => known.test(part))).join('')
  return letters(result) === letters(text) ? result.trim() : ''
}

/** Breaks text into lines, at the largest size that fits. The last line may be cut short. */
async function fit(
  text: string,
  font: string,
  { sizes, across, down, most }: { sizes: number[]; across: number; down: number; most: number },
) {
  // A web address or a file name can be one very long word.
  const words = text.split(' ').flatMap((word) => word.match(/.{1,28}/g) ?? [])
  const widths = await Promise.all(words.map((word) => textWidth(xml(word), font)))
  const space = 26
  for (const size of sizes) {
    const lines: string[] = []
    let used = Infinity
    let fits = true
    for (const [i, word] of words.entries()) {
      const wide = (widths[i] * size) / 100
      if (wide > across) fits = false
      if (used + wide + (space * size) / 100 <= across) {
        lines[lines.length - 1] += ' ' + word
        used += wide + (space * size) / 100
      } else {
        lines.push(word)
        used = wide
      }
    }
    if (fits && lines.length <= most && lines.length * size <= down) return { size, lines }
    if (size === sizes.at(-1)) {
      const kept = lines.slice(0, Math.min(most, Math.floor(down / size)))
      let last = kept.pop()!
      const cut = lines.length > kept.length + 1
      while (last && ((await textWidth(xml(last + '…'), font)) * size) / 100 > across)
        last = Array.from(last).slice(0, -1).join('')
      return { size, lines: [...kept, cut || !fits ? last.replace(/[\s,.;:]+$/, '') + '…' : last] }
    }
  }
  return { size: 0, lines: [] }
}

/** A moon or a sun over hills, peaks or trees. */
function scene(seed: string, top: number) {
  const next = random(seed)
  const night = next() < 0.6
  const kind = ['hills', 'peaks', 'trees'][Math.floor(next() * 3)]
  const tones = night ? ['#5a5a5a', '#3b3b3b', '#000'] : ['#a8a8a8', '#6e6e6e', '#141414']
  const tall = height - top
  const r = 130 + next() * 90
  const [x, y] = [260 + next() * 680, top + r + 80 + next() * 60]
  const circle = (cx: number, cy: number, size: number, fill: string) =>
    `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${size.toFixed(1)}" ${fill}/>`
  let art = `<rect y="${top}" width="${width}" height="${tall}" fill="${night ? '#1c1c1c' : '#dcdcdc'}"/>`
  if (night) {
    for (let i = 0; i < 70; i++)
      art += circle(next() * width, top + 20 + next() * tall * 0.6, 2 + next() * 4, 'fill="#fff"')
    art += circle(x, y, r * 1.22, 'fill="#454545"') + circle(x, y, r, 'fill="#fff"')
    for (const [dx, dy, size] of [
      [-0.35, -0.35, 0.2],
      [0.4, 0.2, 0.27],
      [-0.3, 0.38, 0.12],
    ])
      art += circle(x + dx * r, y + dy * r, size * r, 'fill="#d8d8d8"')
  } else {
    for (let i = 5; i; i--)
      art += circle(x, y, r * (1 + i * 0.32), 'fill="none" stroke="#fff" stroke-width="10"')
    art += circle(x, y, r, 'fill="#fff"')
  }
  for (const [i, tone] of tones.entries()) {
    const base = top + tall * (0.56 + i * 0.15)
    let line = `M0 ${height}`
    if (kind === 'peaks' && i < 2) {
      const wide = width / (4 + i * 2)
      line += ` L0 ${base.toFixed(1)}`
      for (let left = 0; left < width - 1; left += wide)
        line +=
          ` L${(left + wide * (0.3 + next() * 0.4)).toFixed(1)} ${(base - 90 - next() * 150).toFixed(1)}` +
          ` L${(left + wide).toFixed(1)} ${(base + next() * 50).toFixed(1)}`
    } else {
      const [rise, shift, waves] = [60 + next() * 70 - i * 12, next() * 6.28, 1 + next() * 1.2]
      for (let at = 0; at <= width; at += 20)
        line += ` L${at} ${(base + Math.sin((at / width) * 6.28 * waves + shift) * rise).toFixed(1)}`
    }
    art += `<path d="${line} L${width} ${height} Z" fill="${tone}"/>`
    // Trees stand behind the nearest hill.
    if (kind === 'trees' && i === 1)
      for (let tree = 0; tree < 14; tree++) {
        const [at, high] = [next() * width, 150 + next() * 130]
        const foot = top + tall * 0.86 + 60
        art += `<path d="M${at.toFixed(1)} ${(foot - high).toFixed(1)} l${(high * 0.26).toFixed(1)} ${high.toFixed(1)} h${(-high * 0.52).toFixed(1)} Z" fill="${night ? '#1a1a1a' : '#333'}"/>`
      }
  }
  // The sun's rings are cut off at the edge of the sky.
  return `<clipPath id="sky"><rect y="${top}" width="${width}" height="${tall}"/></clipPath><g clip-path="url(#sky)">${art}</g>`
}

export async function coverSvg(text: CoverText) {
  const [kicker, title, subtitle] = [text.kicker, text.title, text.subtitle].map(drawable)
  const label = (value: string, x: number, y: number, size: number, more = '') =>
    `<text x="${x}" y="${y}" font-size="${size}" ${more || sans}>${xml(value)}</text>`
  const end = `text-anchor="end" ${sans}`
  let art =
    `<rect width="${width}" height="${height}" fill="#fff"/><rect x="70" y="56" width="1060" height="14"/>` +
    label(text.number ?? '', 1130, 130, 38, end)
  const line = async (value: string, y: number, size: number, most: number, color: string) => {
    const { lines } = await fit(value, sans, { sizes: [size], across: 1060, down: 999, most })
    return lines.map((words, i) => label(words, 70, y + i * 54, size, `${sans} fill="${color}"`))
  }
  if (kicker)
    art += (
      await line(Array.from(kicker.toUpperCase()).slice(0, 38).join(''), 130, 38, 1, '#000')
    ).join('')
  let bottom = 170
  if (title) {
    const sizes = Array.from({ length: 28 }, (_, i) => 230 - i * 6)
    const { size, lines } = await fit(title, serif, { sizes, across: 1060, down: 580, most: 7 })
    art += lines
      .map((words, i) => label(words, 66, bottom + size * (0.8 + i), size, serif))
      .join('')
    // Room for the tails of letters such as g.
    bottom += size * (lines.length + 0.08)
  }
  if (subtitle) {
    const lines = await line(subtitle, Math.round(bottom + 60), 42, 2, '#333')
    art += lines.join('')
    bottom += 60 + lines.length * 54
  }
  const top = Math.round(title ? Math.max(560, bottom + 40) : bottom)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
${art}${scene([text.kicker, text.number, text.title].join('|'), top)}
${label('Pressline', 70, height - 50, 64, `${serif} fill="#fff"`)}${label(text.count, 1130, height - 52, 36, `${end} fill="#fff"`)}
</svg>`
}

export const cover = async (text: CoverText) => svgToJpeg(await coverSvg(text))
