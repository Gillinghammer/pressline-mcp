// The pictures an agent might draw for you. Each function returns an SVG that uses only the shapes and
// attributes Pressline keeps, so what you see on the Kindle page is what the EPUB builder made of it.
const svg = (height, body) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 936 ${height}" width="936" height="${height}">${body}</svg>`
const text = (x, y, size, value, more = '') =>
  `<text x="${x}" y="${y}" font-family="Helvetica, Arial, sans-serif" font-size="${size}" fill="#111" ${more}>${value}</text>`
const rect = (x, y, width, height, more = 'fill="none"') =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" stroke="#111" stroke-width="5" ${more}/>`
const circle = (x, y, r, fill, more = '') =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${more}/>`
const middle = 'text-anchor="middle"'
const bold = 'font-weight="bold"'

/** The same numbers on every run, so the art does not change. */
function random(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 2 ** 32
  }
}

export function diagram() {
  // A letter e in square pixels, with gray ones where its curves are.
  const letter = ['.+###+.', '+#...#+', '#.....#', '#######', '#......', '+#...#+', '.+###+.']
  const shade = { '.': '#fff', '+': '#999', '#': '#111' }
  const pixels = letter.flatMap((row, y) =>
    [...row].map(
      (c, x) =>
        `<rect x="${60 + x * 42}" y="${10 + y * 42}" width="42" height="42" fill="${shade[c]}" stroke="#bbb" stroke-width="2"/>`,
    ),
  )
  const capsules = [
    ['White', () => true],
    ['Gray', (x) => x < 0],
    ['Black', () => false],
  ].map(([name, whiteAbove], i) => {
    const cx = 160 + i * 308
    const dots = []
    for (let row = 0; row < 7; row++)
      for (let column = -3; column <= 3; column++) {
        const x = column * 37 + (row % 2 ? 18 : 0)
        const y = -99 + row * 33
        if (Math.hypot(x, y) > 116 || row === 3) continue
        const white = row < 3 === whiteAbove(x)
        dots.push(
          circle(cx + x, 594 + y, 15, white ? '#fff' : '#111', 'stroke="#111" stroke-width="3"'),
        )
      }
    return (
      circle(cx, 594, 140, '#ccc', 'stroke="#111" stroke-width="6"') +
      dots.join('') +
      rect(cx - 140, 750, 280, 40, 'fill="#555"') +
      text(cx, 850, 46, name, `${middle} ${bold}`)
    )
  })
  const words = [
    'A charge below each pixel pulls one color',
    'of ink up and the other down. The ink stays',
    'where it is, so a page needs no power until',
    'you turn it.',
  ]
  return svg(
    1140,
    pixels.join('') +
      `<path d="M102 304 L20 392 M144 304 L916 392" stroke="#111" stroke-width="4" stroke-dasharray="12 9"/>` +
      `<rect x="102" y="262" width="42" height="42" fill="none" stroke="#111" stroke-width="7"/>` +
      text(420, 110, 54, 'One letter,', bold) +
      text(420, 172, 54, 'very close up', bold) +
      text(420, 236, 42, 'Each square is a pixel.') +
      rect(20, 392, 896, 50, 'fill="#fff"') +
      text(468, 430, 34, 'Clear top layer', middle) +
      capsules.join('') +
      words.map((line, i) => text(20, 940 + i * 56, 43, line)).join(''),
  )
}

export function wireframe() {
  const crossed = (x, y, w, h) =>
    rect(x, y, w, h, 'fill="#eee"') +
    `<path d="M${x} ${y} L${x + w} ${y + h} M${x + w} ${y} L${x} ${y + h}" stroke="#111" stroke-width="3"/>`
  const bar = (x, y, w, h = 14, fill = '#bbb') =>
    `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${fill}"/>`
  const phone = (x) =>
    rect(x, 90, 412, 900, 'rx="44" fill="#fff"') + bar(x + 146, 118, 120, 12, '#111')
  const pin = (x, y, n) =>
    circle(x, y, 30, '#111') +
    `<text x="${x}" y="${y + 13}" font-family="Helvetica, Arial, sans-serif" font-size="38" font-weight="bold" fill="#fff" text-anchor="middle">${n}</text>`
  const row = (y) =>
    crossed(42, y, 104, 104) +
    bar(166, y + 10, 210, 20, '#555') +
    bar(166, y + 48, 230) +
    bar(166, y + 76, 150)
  const lines = [340, 350, 330, 348, 210].map((w, i) => bar(552, 664 + i * 34, w))
  return svg(
    1140,
    text(16, 54, 46, 'Home', bold) +
      text(520, 54, 46, 'Article', bold) +
      phone(16) +
      text(42, 208, 48, 'My reading', bold) +
      rect(42, 236, 360, 62, 'rx="31" fill="#fff"') +
      circle(78, 266, 11, 'none', 'stroke="#111" stroke-width="5"') +
      `<path d="M86 274 L96 284" stroke="#111" stroke-width="5"/>` +
      text(116, 279, 32, 'Search') +
      [330, 466, 602, 738].map(row).join('') +
      `<path d="M16 884 H428" stroke="#111" stroke-width="5"/>` +
      [90, 222, 354]
        .map((x, i) => rect(x - 24, 912, 48, 48, `rx="10" fill="${i ? '#fff' : '#111'}"`))
        .join('') +
      phone(520) +
      `<path d="M580 170 L556 194 L580 218" fill="none" stroke="#111" stroke-width="7"/>` +
      crossed(552, 246, 348, 246) +
      bar(552, 526, 340, 30, '#111') +
      bar(552, 572, 250, 30, '#111') +
      bar(552, 624, 160, 14, '#777') +
      lines.join('') +
      rect(552, 860, 348, 88, 'rx="16" fill="#111"') +
      `<text x="726" y="917" font-family="Helvetica, Arial, sans-serif" font-size="38" font-weight="bold" fill="#fff" text-anchor="middle">Send to Kindle</text>` +
      `<path d="M400 382 H492 M470 360 L494 382 L470 404" fill="none" stroke="#111" stroke-width="8"/>` +
      pin(404, 330, 1) +
      pin(892, 860, 2) +
      pin(46, 1040, 1) +
      text(92, 1054, 40, 'Tap a story to open it.') +
      pin(46, 1108, 2) +
      text(92, 1122, 40, 'One button, always in reach.'),
  )
}

export function fox() {
  const next = random(11)
  const stars = Array.from({ length: 46 }, () => {
    const [x, y] = [next() * 936, next() * 330]
    return Math.hypot(x - 640, y - 170) < 170
      ? ''
      : circle(x.toFixed(), y.toFixed(), (2 + next() * 4).toFixed(1), '#fff')
  })
  return svg(
    560,
    '<rect width="936" height="560" fill="#222"/>' +
      stars.join('') +
      circle(640, 170, 150, '#444') +
      circle(640, 170, 124, '#fff') +
      circle(600, 130, 24, '#ddd') +
      circle(690, 190, 34, '#ddd') +
      circle(610, 220, 15, '#ddd') +
      '<path d="M0 430 Q240 330 480 420 T936 380 V560 H0 Z" fill="#555"/>' +
      '<path d="M0 500 Q300 380 620 480 T936 480 V560 H0 Z" fill="#111"/>' +
      '<path d="M385 352 Q520 400 622 293" fill="none" stroke="#fff" stroke-width="4"/>' +
      // Tail, body, chest, raised paw, head, ears, cheek, eye and nose.
      '<path d="M262 440 Q130 450 128 350 Q128 300 168 278 Q160 370 268 386 Z" fill="#bbb"/>' +
      '<path d="M128 340 Q128 300 168 278 Q162 318 172 344 Q146 330 128 340 Z" fill="#fff"/>' +
      '<path d="M236 446 Q226 330 306 270 L356 290 Q366 380 352 446 Z" fill="#bbb"/>' +
      '<path d="M316 292 L356 290 Q364 360 348 400 Q318 360 316 292 Z" fill="#fff"/>' +
      '<path d="M334 330 Q372 326 392 344 L388 362 Q360 356 336 362 Z" fill="#bbb"/>' +
      '<path d="M272 236 L270 150 L318 186 L352 180 L384 138 L388 206 L446 256 Q390 300 330 296 Q284 286 272 236 Z" fill="#bbb"/>' +
      '<path d="M446 256 Q390 300 330 296 Q360 262 446 256 Z" fill="#fff"/>' +
      '<path d="M282 172 L306 192 L286 206 Z M378 160 L380 194 L362 186 Z" fill="#555"/>' +
      circle(366, 228, 9, '#111') +
      circle(442, 255, 11, '#111'),
  )
}

/** A maze with one way through. The walls come from a random walk that visits every square once. */
export function maze() {
  const [across, down, size] = [13, 15, 68]
  const next = random(2026)
  const open = new Set()
  const seen = new Set(['0,0'])
  const path = [[0, 0]]
  while (path.length) {
    const [x, y] = path.at(-1)
    const ways = [
      [x + 1, y],
      [x - 1, y],
      [x, y + 1],
      [x, y - 1],
    ].filter(([a, b]) => a >= 0 && b >= 0 && a < across && b < down && !seen.has(`${a},${b}`))
    if (!ways.length) {
      path.pop()
      continue
    }
    const [a, b] = ways[Math.floor(next() * ways.length)]
    // Name a wall after the square to its left or above it.
    open.add(a === x ? `${x},${Math.min(y, b)},below` : `${Math.min(x, a)},${y},right`)
    seen.add(`${a},${b}`)
    path.push([a, b])
  }
  const [left, top] = [26, 62]
  let walls = `M${left + size} ${top} H${left + across * size} V${top + down * size} M${left + (across - 1) * size} ${top + down * size} H${left} V${top}`
  for (let y = 0; y < down; y++)
    for (let x = 0; x < across; x++) {
      const [right, below] = [left + (x + 1) * size, top + (y + 1) * size]
      if (x < across - 1 && !open.has(`${x},${y},right`))
        walls += ` M${right} ${below - size} V${below}`
      if (y < down - 1 && !open.has(`${x},${y},below`))
        walls += ` M${right - size} ${below} H${right}`
    }
  return svg(
    1140,
    `<path d="${walls}" fill="none" stroke="#111" stroke-width="11" stroke-linecap="square"/>` +
      text(left, 40, 44, 'Start', bold) +
      text(left + across * size, 1130, 44, 'Finish', bold + ' text-anchor="end"'),
  )
}
