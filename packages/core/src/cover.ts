import { sansWidths, serifWidths, symbolWidths } from './fonts.js'
import { xml } from './layout.js'
import { canDraw, plainLetters, svgToJpeg } from './raster.js'

const [width, height] = [1200, 1600]
const serif = 'font-family="Pressline Serif" font-weight="600"'
const sans = 'font-family="Pressline Sans" font-weight="600"'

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

/** The text as the fonts can draw it, or nothing if they lack a character that carries meaning. */
function drawable(text = '') {
  // Page titles come from the web and can be any length. A cover never shows this much.
  const plain = plainLetters(text.slice(0, 400).normalize('NFC'))
    // Emoji, and the invisible characters that join them. Older signs such as a minus are not here.
    .replace(/[\u{1f000}-\u{1faff}\p{Cf}\p{Cs}\ufe0f]/gu, '')
    .replace(/[\s\p{Cc}]+/gu, ' ')
    .trim()
  return canDraw(plain) ? plain : ''
}

/** Breaks text into lines at the largest size that fits. The smallest size may cut the end off. */
function fit(
  text: string,
  widths: Record<string, number>,
  { sizes, down, most }: { sizes: number[]; down: number; most: number },
) {
  const across = 1060
  const wide = (value: string) =>
    Array.from(value).reduce(
      (sum, c) => sum + (widths[c] ?? sansWidths[c] ?? symbolWidths[c] ?? 100),
      0,
    )
  const smallest = sizes.at(-1)!
  // A web address or a file name can be one very long word.
  const words = text.split(' ').flatMap((word) => {
    const pieces = ['']
    for (const c of word) {
      if ((wide(pieces.at(-1)! + c) * smallest) / 100 > across) pieces.push('')
      pieces[pieces.length - 1] += c
    }
    return pieces
  })
  for (const size of sizes) {
    const lines = ['']
    for (const word of words) {
      const longer = (lines.at(-1) + ' ' + word).trim()
      if (!lines.at(-1) || (wide(longer) * size) / 100 <= across) lines[lines.length - 1] = longer
      else lines.push(word)
    }
    const room = Math.min(most, Math.floor(down / size))
    const fits = lines.every((line) => (wide(line) * size) / 100 <= across)
    if (fits && lines.length <= room) return { size, lines }
    if (size !== smallest) continue
    let last = lines[room - 1]
    while ((wide(last + '…') * size) / 100 > across) last = Array.from(last).slice(0, -1).join('')
    return { size, lines: [...lines.slice(0, room - 1), last.replace(/[\s,.;:]+$/, '') + '…'] }
  }
  return { size: smallest, lines: [] }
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

export function coverSvg(text: CoverText) {
  const kicker = drawable(text.kicker).toUpperCase()
  const title = drawable(text.title)
  const subtitle = drawable(text.subtitle)
  const label = (value: string, x: number, y: number, size: number, style = sans) =>
    `<text x="${x}" y="${y}" font-size="${size}" ${style}>${xml(value)}</text>`
  const end = `text-anchor="end" ${sans}`
  let art =
    `<rect width="${width}" height="${height}" fill="#fff"/><rect x="70" y="56" width="1060" height="14"/>` +
    label(text.number ?? '', 1130, 130, 38, end)
  if (kicker) {
    // Leave room for the issue number beside it.
    const { lines } = fit(kicker, sansWidths, { sizes: [38], down: 38, most: 1 })
    const short = Array.from(lines[0])
    art += label(short.length > 38 ? short.slice(0, 37).join('') + '…' : lines[0], 70, 130, 38)
  }
  let bottom = 170
  if (title) {
    const sizes = Array.from({ length: 28 }, (_, i) => 230 - i * 6)
    // One font for the whole title. The serif lacks some letters, such as those of Vietnamese.
    const [style, widths] = Array.from(title).every((c) => c in serifWidths || c in symbolWidths)
      ? [serif, serifWidths]
      : [sans, sansWidths]
    // Room for the tails of letters such as g above the next line.
    const step = 1.1
    const { size, lines } = fit(title, widths, { sizes, down: 580 / step, most: 7 })
    for (const [i, line] of lines.entries())
      art += label(line, 66, Math.round(bottom + size * (0.8 + i * step)), size, style)
    bottom += size * (lines.length * step)
  }
  if (subtitle) {
    const { lines } = fit(subtitle, sansWidths, { sizes: [42], down: 84, most: 2 })
    for (const [i, line] of lines.entries())
      art += label(line, 70, Math.round(bottom + 60 + i * 54), 42, `${sans} fill="#333"`)
    bottom += 60 + lines.length * 54
  }
  const top = Math.round(title ? Math.max(560, bottom + 40) : bottom)
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
${art}${scene([text.kicker, text.number, text.title].join('|').slice(0, 1000), top)}
${label('Pressline', 70, height - 50, 64, `${serif} fill="#fff"`)}${label(text.count, 1130, height - 52, 36, `${end} fill="#fff"`)}
</svg>`
}

/** Nothing if the drawing fails. A book without a cover is better than no book. */
export async function cover(text: CoverText) {
  try {
    return await svgToJpeg(coverSvg(text))
  } catch (error) {
    console.error('Could not draw a cover:', error)
  }
}
