import { initWasm, Resvg } from '@resvg/resvg-wasm'
import jpeg from 'jpeg-js'
import { fonts } from './fonts.js'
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
    buffers = fonts()
    if (compiled) return initWasm(compiled)
    const { readFile } = await import('node:fs/promises')
    const { createRequire } = await import('node:module')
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
      defaultFontFamily: 'Libre Franklin',
      sansSerifFamily: 'Libre Franklin',
      monospaceFamily: 'Libre Franklin',
      serifFamily: 'Libre Caslon Condensed SemiBold',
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
  const zoom = Math.min(1200 / drawing.width, 1600 / drawing.height)
  drawing.free()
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

/** The width of a line of text at size 100, in the font that will draw it. */
export async function textWidth(text: string, font: string) {
  await startRenderer()
  const box = new Resvg(
    `<svg xmlns="http://www.w3.org/2000/svg" width="9000" height="200"><text y="100" font-size="100" ${font}>${text}</text></svg>`,
    { font: { fontBuffers: buffers } },
  )
  const { x = 0, width = 0 } = box.getBBox() ?? {}
  box.free()
  return x + width
}
