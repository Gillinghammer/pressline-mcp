import { unzlibSync, zlibSync } from 'fflate'

function concat(parts: Uint8Array[]) {
  const result = new Uint8Array(parts.reduce((n, part) => n + part.length, 0))
  let offset = 0
  for (const part of parts) {
    result.set(part, offset)
    offset += part.length
  }
  return result
}

function chunk(type: string, data: Uint8Array) {
  const bytes = new Uint8Array(data.length + 12)
  const view = new DataView(bytes.buffer)
  view.setUint32(0, data.length)
  bytes.set(new TextEncoder().encode(type), 4)
  bytes.set(data, 8)
  let crc = -1
  for (const byte of bytes.subarray(4, -4)) {
    crc ^= byte
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0)
  }
  view.setUint32(bytes.length - 4, ~crc)
  return bytes
}

function paeth(left: number, up: number, corner: number) {
  const a = Math.abs(up - corner)
  const b = Math.abs(left - corner)
  const c = Math.abs(left + up - 2 * corner)
  return a <= b && a <= c ? left : b <= c ? up : corner
}

/** Packs 8-bit scanlines, each led by its filter byte. Color type 0 is gray and 4 is gray with alpha. */
export function encodePng(width: number, height: number, colorType: 0 | 4, scanlines: Uint8Array) {
  const header = new Uint8Array(13)
  const view = new DataView(header.buffer)
  view.setUint32(0, width)
  view.setUint32(4, height)
  header.set([8, colorType], 8)
  return concat([
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    chunk('IHDR', header),
    chunk('IDAT', zlibSync(scanlines)),
    chunk('IEND', new Uint8Array()),
  ])
}

// Convert ordinary non-interlaced 8-bit RGB(A) PNGs. Preserve indexed,
// transparent-key, high precision and large files for device-side rendering.
export function grayscalePng(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const width = view.getUint32(16)
  const height = view.getUint32(20)
  if (!width || !height || view.getUint32(8) !== 13 || view.getUint32(12) !== 0x49484452)
    throw Error('Invalid IHDR')
  const parts: Uint8Array[] = []
  let retain = false
  let end = false
  for (let at = 33; at + 12 <= bytes.length;) {
    const size = view.getUint32(at)
    const type = view.getUint32(at + 4)
    if (at + size + 12 > bytes.length) throw Error('Invalid PNG length')
    if (type === 0x49444154) parts.push(bytes.subarray(at + 8, at + 8 + size))
    if (type === 0x74524e53) retain = true
    if (type === 0x49454e44) {
      end = true
      break
    }
    at += 12 + size
  }
  if (!parts.length || !end) throw Error('Incomplete PNG')
  if (
    retain ||
    width * height > 3_000_000 ||
    bytes[24] !== 8 ||
    ![2, 6].includes(bytes[25]) ||
    bytes[28]
  )
    return bytes
  const channels = bytes[25] === 2 ? 3 : 4
  const stride = width * channels + 1
  const raw = unzlibSync(concat(parts), { out: new Uint8Array(stride * height + 1) })
  if (raw.length !== stride * height) throw Error('Invalid scanlines')
  const gray = new Uint8Array((width * (channels - 2) + 1) * height)
  let out = 0
  for (let y = 0; y < height; y++) {
    const start = y * stride
    const filter = raw[start]
    if (filter > 4) throw Error('Unknown PNG filter')
    out++ // Output scanlines use filter 0
    for (let i = start + 1; i < start + stride; i++) {
      const left = i > start + channels ? raw[i - channels] : 0
      const up = y ? raw[i - stride] : 0
      const corner = y && i > start + channels ? raw[i - stride - channels] : 0
      raw[i] +=
        filter === 4
          ? paeth(left, up, corner)
          : filter === 3
            ? (up + left) >> 1
            : filter === 2
              ? up
              : filter === 1
                ? left
                : 0
    }
    for (let i = start + 1; i < start + stride; i += channels) {
      gray[out++] = Math.round(0.299 * raw[i] + 0.587 * raw[i + 1] + 0.114 * raw[i + 2])
      if (channels === 4) gray[out++] = raw[i + 3]
    }
  }
  return encodePng(width, height, channels === 4 ? 4 : 0, gray)
}
