import { initWasm, Resvg } from '@resvg/resvg-wasm'
import jpeg from 'jpeg-js'
import { fontFiles } from './fonts.js'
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

const open = (svg: string, zoom = 1) =>
  new Resvg(svg, {
    background: 'white',
    fitTo: { mode: 'zoom', value: zoom },
    font: {
      fontBuffers: buffers,
      defaultFontFamily: 'Pressline Sans',
      sansSerifFamily: 'Pressline Sans',
      monospaceFamily: 'Pressline Sans',
      serifFamily: 'Pressline Serif',
    },
  })

function draw(svg: string, zoom?: number) {
  const drawing = open(svg, zoom)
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
  await startRenderer()
  const { width, height, pixels } = draw(svg)
  return new Uint8Array(jpeg.encode({ data: pixels, width, height }, 88).data)
}

/** A gray PNG that fills a Kindle screen, whatever size the drawing says it is. */
export async function svgToPng(svg: string) {
  await startRenderer()
  const drawing = open(svg)
  const { width: wide, height: tall } = drawing
  drawing.free()
  // A thin line still needs one pixel.
  const zoom = Math.max(Math.min(1200 / wide, 1600 / tall), 1 / Math.min(wide, tall))
  if (!(wide * tall * zoom * zoom <= 2_000_000)) throw new Error('This drawing has no usable size')
  const { width, height, pixels } = draw(svg, zoom)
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
