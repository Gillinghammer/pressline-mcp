import { DOMParser } from 'linkedom'
import { gifToPng } from './gif.js'
import { download } from './http.js'
import { grayscalePng } from './png.js'
import { svgToPng } from './raster.js'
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
    'x y width height rx ry cx cy r x1 x2 y1 y2 dx dy points d transform opacity fill fill-opacity ' +
    'stroke stroke-width stroke-opacity stroke-linecap stroke-linejoin stroke-dasharray ' +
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

// Rebuild a static subset. Never forward active content, CSS, DTDs or resource references.
function staticSvg(bytes: Uint8Array) {
  const source = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  if (!/<svg[\s>]/.test(source) || /<!DOCTYPE/i.test(source)) return null
  const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  if (root?.localName !== 'svg') return null
  let visible = false
  let [count, labels, letters, deepest] = [0, 0, 0, 0]
  function render(el: Element, depth: number, layers = 0): string {
    const tag = el.localName
    if (depth > 64 || (depth && !shapes.has(tag))) return ''
    count++
    if (tag === 'text' || tag === 'tspan') labels++
    // Each see-through group is drawn on a page of its own first.
    if (el.hasAttribute('opacity')) deepest = Math.max(deepest, ++layers)
    if (!['g', 'title', 'desc', 'svg'].includes(tag)) visible = true
    let result = depth ? '<' + tag : '<svg xmlns="http://www.w3.org/2000/svg"'
    for (const name of el.getAttributeNames()) {
      if (!attrs.has(name) && (depth || name !== 'viewBox')) continue
      const value = el.getAttribute(name)!
      if (/url\s*\(|[\\:;]|\/\*/i.test(value)) continue
      result +=
        ' ' +
        name +
        '="' +
        xml(name === 'fill' || name === 'stroke' ? grayPaint(value) : value) +
        '"'
    }
    result += '>'
    for (const child of el.childNodes) {
      if (child.nodeType === 1) result += render(child as Element, depth + 1, layers)
      if (child.nodeType === 3 && ['text', 'tspan', 'title', 'desc'].includes(tag)) {
        letters += child.textContent?.length ?? 0
        result += xml(child.textContent ?? '')
      }
    }
    return result + '</' + tag + '>'
  }
  const svg = render(root as unknown as Element, 0)
  // Drawing takes time and memory that the size of the picture does not limit, and a Worker has 128 MB
  // for everything. These allow far more than a chart or a diagram needs.
  const simple =
    count <= 10_000 && labels <= 1000 && letters <= 20_000 && deepest <= 4 && svg.length <= 400_000
  return visible && simple ? svg : null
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
    return svg
      ? { bytes: await svgToPng(svg), filename: stem + '.png', mimeType: 'image/png' }
      : null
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
