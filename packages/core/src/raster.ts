import { initWasm, Resvg } from '@resvg/resvg-wasm'
import jpeg from 'jpeg-js'
import { fontFiles, sansWidths, symbolWidths } from './fonts.js'
import { encodePng } from './png.js'

// Amazon cannot turn a book that holds an SVG into reflowable text. It delivers the book like a PDF,
// without a cover (error E016). So every SVG is drawn here, and books hold only JPEG and PNG.

let ready: Promise<unknown> | undefined
let buffers: Uint8Array[] = []

let compiled: WebAssembly.Module | undefined
/** A Worker may not compile WebAssembly, so it hands over the module it was deployed with. */
export function useRenderer(module?: WebAssembly.Module) {
  compiled = module
}

function startRenderer() {
  ready ??= (async () => {
    buffers = fontFiles()
    if (compiled) return initWasm(compiled)
    // Named at run time, so a bundler for a Worker or a browser does not look for them.
    const node = 'node:'
    const { readFile } = (await import(node + 'fs/promises')) as typeof import('node:fs/promises')
    const { createRequire } = (await import(node + 'module')) as typeof import('node:module')
    const path = createRequire(import.meta.url).resolve('@resvg/resvg-wasm/index_bg.wasm')
    return initWasm(await readFile(path))
  })().catch((error) => {
    ready = undefined
    throw error
  })
  return ready
}

/** Mathematical italics and the like become the plain letters that the fonts have. */
export const plainLetters = (text: string) =>
  text.replace(/[\u{1d400}-\u{1d7ff}]/gu, (c) => c.normalize('NFKC'))
export const canDraw = (text: string) =>
  Array.from(text).every((c) => c in sansWidths || c in symbolWidths || /[\s\p{Cf}]/u.test(c))

async function draw(svg: string) {
  await startRenderer()
  const drawing = new Resvg(svg, {
    background: 'white',
    font: {
      fontBuffers: buffers,
      defaultFontFamily: 'Pressline Sans',
      sansSerifFamily: 'Pressline Sans',
      monospaceFamily: 'Pressline Sans',
      serifFamily: 'Pressline Serif',
    },
  })
  try {
    const image = drawing.render()
    const { width, height, pixels } = image
    image.free()
    return { width, height, pixels }
  } finally {
    drawing.free()
  }
}

export async function svgToJpeg(svg: string) {
  const { width, height, pixels } = await draw(svg)
  return new Uint8Array(jpeg.encode({ data: pixels, width, height }, 88).data)
}

/** A gray PNG that fills a Kindle screen, whatever size the drawing says it is. */
export async function svgToPng(inside: string, view: number[]) {
  const svg = (attributes: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" ${attributes}>${inside}</svg>`
  let [x, y, wide, tall] = view
  if (!(wide > 0 && tall > 0)) {
    // No size given. Measure what is drawn.
    await startRenderer()
    const drawing = new Resvg(svg('width="100" height="100"'), { font: { fontBuffers: buffers } })
    const box = drawing.getBBox()
    drawing.free()
    if (!box) throw new Error('This drawing is empty')
    ;[x, y, wide, tall] = [box.x, box.y, box.width || 1, box.height || 1]
  }
  const zoom = Math.min(1200 / wide, 1600 / tall)
  // A thin line still gets one pixel.
  const size = [wide, tall].map((side) => Math.max(1, Math.round(side * zoom)))
  const { width, height, pixels } = await draw(
    svg(
      `width="${size[0]}" height="${size[1]}" viewBox="${x} ${y} ${wide} ${tall}" preserveAspectRatio="none"`,
    ),
  )
  const rows = new Uint8Array((width + 1) * height)
  for (let y = 0, from = 0, to = 0; y < height; y++) {
    to++ // Filter 0
    for (let x = 0; x < width; x++, from += 4)
      rows[to++] = Math.round(
        0.299 * pixels[from] + 0.587 * pixels[from + 1] + 0.114 * pixels[from + 2],
      )
  }
  return encodePng(width, height, 0, rows)
}
