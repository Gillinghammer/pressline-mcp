import { DOMParser } from 'linkedom'
import { gifToPng } from './gif.js'
import { download } from './http.js'
import { grayscalePng } from './png.js'
import { canDraw, plainLetters, svgToPng } from './raster.js'
import type { ImageAsset, ImageOptions } from './types.js'

const limit = 3 * 1024 * 1024
const shapes = new Set([
  'g',
  'rect',
  'circle',
  'ellipse',
  'line',
  'polyline',
  'polygon',
  'path',
  'text',
  'tspan',
  'title',
  'desc',
])
const attrs = new Set(
  (
    'x y width height rx ry cx cy r x1 x2 y1 y2 dx dy points d transform fill ' +
    'stroke stroke-width ' +
    'fill-rule font-size font-family font-weight text-anchor'
  ).split(' '),
)

function xml(text: string) {
  return text
    .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
}

function grayPaint(value: string) {
  const hex = value.trim().match(/^#([a-f0-9]{3}|[a-f0-9]{6})$/i)?.[1]
  const rgb = hex
    ? (hex.length === 3 ? hex.replace(/./g, '$&$&') : hex).match(/../g)?.map((x) => parseInt(x, 16))
    : value
        .trim()
        .match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i)
        ?.slice(1)
        .map(Number)
  if (!rgb) return value
  const shade = Math.min(255, Math.round(rgb[0] * 0.299 + rgb[1] * 0.587 + rgb[2] * 0.114))
  return '#' + shade.toString(16).padStart(2, '0').repeat(3)
}

const share = (value: string | null) => {
  const number = parseFloat(value ?? '') / (value?.trim().endsWith('%') ? 100 : 1)
  return number >= 0 && number < 1 ? number : 1
}
const pixels = (value: string | null) =>
  /^\s*[\d.]+(px)?\s*$/.test(value ?? '') ? parseFloat(value!) : 0

/** No less than the length of a shape's outline, or NaN if that is not clear. Curves count as their control lines. */
function outline(el: Element) {
  const [w, h, x1, y1, x2, y2, r, rx, ry] = 'width height x1 y1 x2 y2 r rx ry'
    .split(' ')
    .map((name) => parseFloat(el.getAttribute(name) ?? '0'))
  const tag = el.localName
  if (tag === 'rect') return 2 * (w + h)
  if (tag === 'line') return Math.hypot(x2 - x1, y2 - y1)
  if (tag === 'circle' || tag === 'ellipse') return 7 * Math.max(r, rx, ry)
  const path = tag === 'path' ? el.getAttribute('d') : 'M' + el.getAttribute('points') + 'Z'
  if (tag === 'text' || tag === 'tspan' || !path) return NaN
  const sizes: Record<string, number> = { m: 2, l: 2, t: 2, h: 1, v: 1, s: 4, q: 4, c: 6, a: 7 }
  let [length, atX, atY, startX, startY] = [0, 0, 0, 0, 0]
  for (const [, command, rest] of path.matchAll(/([a-df-z])([^a-df-z]*)/gi)) {
    const kind = command.toLowerCase()
    const move = (toX: number, toY: number) => {
      length += Math.hypot(toX - atX, toY - atY)
      ;[atX, atY] = [toX, toY]
    }
    if (kind === 'z') {
      move(startX, startY)
      continue
    }
    const numbers = (rest.match(/[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi) ?? []).map(Number)
    const size = sizes[kind]
    // The flags of an arc can run into the next number, so its parts are not certain.
    if (!size || (kind === 'a' && numbers.length % 7)) return NaN
    for (let i = 0; i + size <= numbers.length; i += size) {
      const part = numbers.slice(i, i + size)
      const [fromX, fromY] = command === kind ? [atX, atY] : [0, 0]
      if (kind === 'h') move(fromX + part[0], atY)
      else if (kind === 'v') move(atX, fromY + part[0])
      else if (kind === 'a') {
        const before = length
        move(fromX + part[5], fromY + part[6])
        length += 7 * Math.max(Math.abs(part[0]), Math.abs(part[1]), length - before)
      } else for (let k = 0; k < size; k += 2) move(fromX + part[k], fromY + part[k + 1])
      if (kind === 'm' && !i) [startX, startY] = [atX, atY]
    }
  }
  // A smooth curve has a hidden control point as far out as the one before it.
  return /[st]/i.test(path) ? 3 * length : length
}

type Paint = {
  layer: number
  fill: number
  stroke: number
  dash: string
  cap: string
  join: string
}

/**
 * Rebuilds a static subset. Never forwards active content, CSS, DTDs or resource references.
 * The time and memory a drawing takes do not follow from its size on the page, and a Worker has 128 MB
 * for everything, so this also keeps out what makes one expensive.
 */
function staticSvg(bytes: Uint8Array) {
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (!/<svg[\s>]/.test(source) || /<!DOCTYPE/i.test(source)) return null
  const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  if (root?.localName !== 'svg') return null
  const box = (root.getAttribute('viewBox') ?? '')
    .trim()
    .split(/[\s,]+/)
    .map(Number)
  const view =
    box.length === 4 && box.every(Number.isFinite)
      ? box
      : [0, 0, pixels(root.getAttribute('width')), pixels(root.getAttribute('height'))]
  let [count, labels, letters, dashes] = [0, 0, 0, 0]
  const undrawn: string[] = []
  function render(el: Element, depth: number, above: Paint): string {
    // Styles on the svg element apply to everything inside, as they do on a group.
    const tag = depth ? el.localName : 'g'
    if (depth > 64 || !shapes.has(tag)) return ''
    const group = tag === 'g'
    if (!group && tag !== 'title' && tag !== 'desc') count++
    const own = (name: string) => el.getAttribute(name)
    // A see-through group needs a page of its own in memory. Fading each shape instead needs none.
    const paint = {
      layer: above.layer * share(own('opacity')),
      cap: own('stroke-linecap') ?? above.cap,
      join: own('stroke-linejoin') ?? above.join,
      fill: own('fill-opacity') ? share(own('fill-opacity')) : above.fill,
      stroke: own('stroke-opacity') ? share(own('stroke-opacity')) : above.stroke,
      dash: own('stroke-dasharray')?.slice(0, 64) ?? above.dash,
    }
    let result = '<' + tag
    const add = (name: string, value: string) => {
      if (!/url\s*\(|[\\:;]|\/\*/i.test(value)) result += ` ${name}="${xml(value)}"`
    }
    for (const name of el.getAttributeNames()) {
      if (!attrs.has(name)) continue
      const value = own(name)!
      if (value.length > 300 && name !== 'd' && name !== 'points') continue
      add(name, name === 'fill' || name === 'stroke' ? grayPaint(value) : value)
    }
    if (!group) {
      if (paint.layer * paint.fill < 1) add('fill-opacity', String(paint.layer * paint.fill))
      if (paint.layer * paint.stroke < 1) add('stroke-opacity', String(paint.layer * paint.stroke))
      // Each round corner or end adds many points. On a path this long they cannot be told apart.
      if ((own('d') ?? own('points') ?? '').length <= 20_000) {
        if (paint.cap) add('stroke-linecap', paint.cap.slice(0, 20))
        if (paint.join) add('stroke-linejoin', paint.join.slice(0, 20))
      }
      if (paint.dash) {
        // Every dash is a shape of its own. Past a limit the lines are drawn solid.
        const pattern = paint.dash.split(/[\s,]+/).reduce((sum, part) => sum + parseFloat(part), 0)
        const more = outline(el) / pattern
        if (more >= 0 && dashes + more <= 5000) {
          dashes += more
          add('stroke-dasharray', paint.dash)
        }
      }
    }
    result += '>'
    if (tag === 'text') {
      labels++
      const label = el.textContent?.replace(/\s+/g, ' ').trim() ?? ''
      if (!canDraw(plainLetters(label))) undrawn.push(label)
    }
    for (const child of el.childNodes) {
      if (child.nodeType === 1) result += render(child as Element, depth + 1, paint)
      if (child.nodeType === 3 && ['text', 'tspan', 'title', 'desc'].includes(tag)) {
        letters += child.textContent?.length ?? 0
        result += xml(plainLetters(child.textContent ?? ''))
      }
    }
    return result + '</' + tag + '>'
  }
  const inside = render(root as unknown as Element, 0, {
    layer: 1,
    fill: 1,
    stroke: 1,
    dash: '',
    cap: '',
    join: '',
  })
  if (!count || count > 10_000 || labels > 1000 || letters > 20_000 || inside.length > 400_000)
    return null
  return { inside, view, undrawn }
}

export async function processImage(
  bytes: Uint8Array,
  filename: string,
): Promise<ImageAsset | null> {
  try {
    if (!bytes.length || bytes.length > limit) return null
    const stem =
      filename
        .split(/[\\/]/)
        .pop()
        ?.replace(/\.[^.]*$/, '')
        .replace(/[^A-Za-z0-9_-]/g, '')
        .slice(0, 64) || 'figure'
    if ([137, 80, 78, 71, 13, 10, 26, 10].every((n, i) => bytes[i] === n))
      return { bytes: grayscalePng(bytes), filename: stem + '.png', mimeType: 'image/png' }
    if (/^GIF8[79]a/.test(new TextDecoder('latin1').decode(bytes.subarray(0, 6))))
      return { bytes: gifToPng(bytes), filename: stem + '.png', mimeType: 'image/png' }
    if (
      bytes.length > 16 &&
      bytes[0] === 255 &&
      bytes[1] === 216 &&
      bytes[2] === 255 &&
      bytes.at(-2) === 255 &&
      bytes.at(-1) === 217
    )
      return { bytes, filename: stem + '.jpg', mimeType: 'image/jpeg' }
    const svg = staticSvg(bytes)
    if (!svg) return null
    const drawn = await svgToPng(svg.inside, svg.view)
    const labels = svg.undrawn.length ? { labels: svg.undrawn } : {}
    return { bytes: drawn, filename: stem + '.png', mimeType: 'image/png', ...labels }
  } catch {
    return null
  }
}

export async function fetchAndProcessImage(
  url: string,
  options: ImageOptions = {},
): Promise<ImageAsset | null> {
  try {
    const image = await download(url, limit, 8000, options.fetch)
    return await processImage(image.bytes, new URL(image.url).pathname)
  } catch {
    return null
  }
}
