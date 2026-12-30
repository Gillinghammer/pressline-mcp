import { encodePng } from './png.js'

/** Turns the LZW codes of one frame into color numbers. */
function unpack(data: Uint8Array, minBits: number, count: number) {
  const pixels = new Uint8Array(count)
  const clear = 1 << minBits
  // Each code stands for an earlier code plus one more color, so a run is read back to front.
  const before = new Int16Array(4096)
  const color = new Uint8Array(4096)
  const length = new Uint16Array(4096)
  for (let i = 0; i < clear; i++) {
    color[i] = i
    length[i] = 1
  }
  let bits = minBits + 1
  let next = clear + 2
  let last = -1
  let at = 0
  let held = 0
  let buffer = 0
  for (const byte of data) {
    buffer |= byte << held
    held += 8
    while (held >= bits) {
      const code = buffer & ((1 << bits) - 1)
      buffer >>>= bits
      held -= bits
      if (code === clear) {
        bits = minBits + 1
        next = clear + 2
        last = -1
        continue
      }
      if (code === clear + 1 || at >= count) return pixels
      if (code > next || (code === next && last < 0)) throw Error('Invalid GIF data')
      if (last >= 0 && next < 4096) {
        before[next] = last
        length[next] = length[last] + 1
        let first = code === next ? last : code
        while (length[first] > 1) first = before[first]
        color[next++] = color[first]
        if (next === 1 << bits && bits < 12) bits++
      }
      let run = code
      for (let i = at + length[code] - 1; i >= at; i--) {
        if (i < count) pixels[i] = color[run]
        run = before[run]
      }
      at += length[code]
      last = code
    }
  }
  return pixels
}

/** The first frame of a GIF as a gray PNG, because a Kindle does not play animations. */
export function gifToPng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const size = (at: number) => view.getUint16(at, true)
  const width = size(6)
  const height = size(8)
  if (!width || !height || width * height > 3_000_000) throw Error('Unusable GIF size')
  const tableSize = (flags: number) => (flags & 128 ? 3 << ((flags & 7) + 1) : 0)
  let palette = bytes.subarray(13, 13 + tableSize(bytes[10]))
  let clearColor = -1
  let at = 13 + palette.length
  const skipBlocks = () => {
    while (bytes[at]) at += bytes[at] + 1
    at++
  }
  while (bytes[at] === 0x21) {
    if (bytes[at + 1] === 0xf9 && bytes[at + 3] & 1) clearColor = bytes[at + 6]
    at += 2
    skipBlocks()
  }
  if (bytes[at] !== 0x2c) throw Error('GIF without a picture')
  const [left, top, w, h] = [1, 3, 5, 7].map((offset) => size(at + offset))
  const flags = bytes[at + 9]
  at += 10
  if (flags & 128) palette = bytes.subarray(at, at + tableSize(flags))
  at += tableSize(flags)
  const minBits = bytes[at++]
  if (!(minBits > 1 && minBits < 9) || left + w > width || top + h > height)
    throw Error('Invalid GIF frame')
  const start = at
  skipBlocks()
  const data = new Uint8Array(at - start)
  let used = 0
  for (let i = start; bytes[i]; i += bytes[i] + 1) {
    data.set(bytes.subarray(i + 1, i + 1 + bytes[i]), used)
    used += bytes[i]
  }
  const pixels = unpack(data.subarray(0, used), minBits, w * h)
  // White paper shows through where the frame is transparent or does not reach.
  const gray = new Uint8Array((width + 1) * height).fill(255)
  for (let y = 0; y < height; y++) gray[y * (width + 1)] = 0
  // Interlaced rows arrive in four passes.
  const rows =
    flags & 64
      ? [
          [0, 8],
          [4, 8],
          [2, 4],
          [1, 2],
        ]
      : [[0, 1]]
  let row = 0
  for (const [first, step] of rows)
    for (let y = first; y < h; y += step, row++)
      for (let x = 0; x < w; x++) {
        const color = pixels[row * w + x]
        if (color === clearColor) continue
        const [r, g, b] = palette.subarray(color * 3, color * 3 + 3)
        gray[(top + y) * (width + 1) + 1 + left + x] = Math.round(0.299 * r + 0.587 * g + 0.114 * b)
      }
  return encodePng(width, height, 0, gray)
}
