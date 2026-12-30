// Draws the Kindle pages at the top of the landing page. A real post goes through the same code as
// send_url, and a few pages of the finished book become pictures in the 16 grays of an e-ink screen.
// Run `npm run specimen` after changing EPUB layout or styles. It needs the web and
// chrome-headless-shell. The book itself is left in dist/examples for a closer look.
import {
  buildSingleArticleEpub,
  extractUrl,
  markdownToArticle,
  processImage,
} from '@pressline/core'
import { unzipSync, unzlibSync } from 'fflate'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { png } from './png.mjs'

const post = 'https://waitbutwhy.com/2015/01/artificial-intelligence-revolution-1.html'
// The size of the screen in CSS pixels. Pictures are saved at twice that for sharp displays.
const [width, height] = [364, 485]

/** The pages to show. `find` picks the page that holds it. */
const shots = [
  {
    chapter: 'cover',
    alt: 'The cover: The AI Revolution, The Road to Superintelligence, by Tim Urban.',
  },
  { chapter: 'nav', alt: 'The contents page.' },
  {
    chapter: 'article-01',
    find: 'img[src*="-01-1."]',
    alt: 'A page with a drawing. A line for human progress runs flat for a long time, then shoots straight up. A stick figure stands just before the rise.',
  },
  {
    chapter: 'article-01',
    find: 'img[src*="-01-2."]',
    alt: 'The same drawing as the stick figure sees it, without the rise. Below it: Which probably feels pretty normal.',
  },
  {
    chapter: 'article-01',
    find: 'h2',
    alt: 'A page of text. It opens a chapter called The Far Future, Coming Soon.',
  },
  {
    chapter: 'article-01',
    find: 'img[src*="-01-3."]',
    alt: 'A page with a chart of human progress over time. Arrows mark good and bad guesses about the future.',
  },
  {
    chapter: 'article-01',
    find: 'img[src*="-01-4."]',
    alt: 'A page with a chart of human progress that climbs in waves shaped like the letter S.',
  },
]

/** Changes when the builder writes different pages, so a test can ask for new pictures. */
export async function fingerprint() {
  const article = markdownToArticle({
    title: 'A sample',
    author: 'Pressline',
    source: 'Pressline',
    sourceUrl: 'https://example.org/sample',
    content:
      '## Part one\n\nText with a [link](https://example.org).\n\n> A quote\n\n![A square](https://example.org/a.svg)\n\n1. One\n2. Two',
  })
  const square = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="9" height="9"/></svg>'
  const book = await buildSingleArticleEpub(article, {
    date: new Date('2026-12-30'),
    fetch: async () => new Response(square),
  })
  const hash = createHash('sha256')
  for (const [path, bytes] of Object.entries(unzipSync(book)))
    if (/\.(css|xhtml|svg)$/.test(path)) hash.update(path).update(bytes)
  return hash.digest('hex').slice(0, 16)
}

/** Runs in the browser. Lays the chapters out in columns, one a page, and shows the page asked for. */
function openPage({ width, chapters, shots }) {
  const margin = 26
  const frames = [...document.querySelectorAll('iframe')]
  const pages = frames.map(({ contentDocument: { head, body } }, i) => {
    const style = head.appendChild(head.ownerDocument.createElement('style'))
    if (chapters[i] === 'cover') {
      style.textContent = 'body{margin:0!important}'
      return 1
    }
    style.textContent = `html{overflow:hidden}body{box-sizing:border-box;height:100vh;margin:0!important;
      padding:${margin}px ${margin}px 42px;font-size:15px!important;column-fill:auto;
      column-width:${width - 2 * margin}px;column-gap:${2 * margin}px}`
    return Math.max(1, Math.ceil((body.scrollWidth - margin) / width))
  })
  const { chapter, find } = shots[location.hash.slice(1)]
  const at = chapters.indexOf(chapter)
  frames.forEach((frame, i) => (frame.hidden = i !== at))
  const { body, title } = frames[at].contentDocument
  const target = find && body.querySelector(find)
  const page = target ? Math.floor(target.getBoundingClientRect().left / width) : 0
  body.style.transform = `translateX(${-page * width}px)`
  const sum = (list) => list.reduce((total, n) => total + n, 0)
  const [name, number] = document.querySelectorAll('span')
  name.textContent = title
  number.textContent = `Page ${sum(pages.slice(0, at)) + page + 1} of ${sum(pages)}`
  document.querySelector('p').hidden = chapter === 'cover'
}

/** Turns a screenshot into the grays an e-ink screen can draw, two pixels to a byte. */
function sixteenGrays(screenshot) {
  const { bytes } = processImage(screenshot, 'page.png')
  const [across, down] = [2 * width, 2 * height]
  // The packed pixels sit between a header and an ending that never change in size. Each row starts
  // with a filter byte, which is always 0 here.
  const pixels = unzlibSync(bytes.subarray(41, -16))
  const step = pixels.length / down
  const channels = (step - 1) / across
  const gray = (x, y) => Math.round(pixels[y * step + 1 + x * channels] / 17)
  const rows = Array.from({ length: down }, (_, y) =>
    Buffer.from(
      Array.from({ length: width }, (_, x) => (gray(2 * x, y) << 4) | gray(2 * x + 1, y)),
    ),
  )
  return png({ width: across, height: down, depth: 4, type: 0, rows })
}

async function save(path, data) {
  await mkdir(dirname(path), { recursive: true })
  await writeFile(path, data)
}

async function build() {
  const article = await extractUrl(post)
  const book = await buildSingleArticleEpub(article)
  const files = unzipSync(book)
  const wanted = article.html.match(/<img\s/g)?.length ?? 0
  const pictures = Object.keys(files).filter((path) => path.startsWith('OEBPS/images/article'))
  if (pictures.length !== wanted)
    throw new Error(`The book holds ${pictures.length} of the ${wanted} pictures in the post.`)

  const root = fileURLToPath(new URL('..', import.meta.url))
  const folder = join(root, 'dist/examples/specimen')
  await save(folder + '.epub', book)
  for (const [path, bytes] of Object.entries(files)) await save(join(folder, path), bytes)
  const chapters = ['cover', 'nav', 'intro', 'article-01']
  const reader = join(folder, 'reader.html')
  await save(
    reader,
    `<!doctype html><meta charset="utf-8"><style>
body { margin: 0; overflow: hidden; background: #fff; }
iframe { display: block; width: ${width}px; height: ${height}px; border: 0; }
p { position: absolute; left: 26px; right: 26px; bottom: 12px; display: flex; gap: 1rem; margin: 0; font: 11.5px/1.4 Helvetica, Arial, sans-serif; color: #333; }
span:first-child { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
[hidden] { display: none; }
</style>${chapters.map((name) => `<iframe src="OEBPS/${name}.xhtml"></iframe>`).join('')}
<p><span></span><span></span></p>
<script>${openPage}
onload = () => openPage(${JSON.stringify({ width, chapters, shots })})</script>`,
  )

  for (const i of shots.keys()) {
    const shot = join(folder, `page-${i + 1}.png`)
    const page = pathToFileURL(reader).href + '#' + i
    const args = ['scripts/share-card/render.sh', page, shot, `${width},${height}`, '2']
    execFileSync('sh', args, { cwd: root, stdio: ['ignore', 'ignore', 'pipe'] })
    const drawn = sixteenGrays(await readFile(shot))
    await save(join(root, `apps/worker/public/specimen/${i + 1}.png`), drawn)
  }
  const facts = { post, built: await fingerprint(), pages: shots.map((shot) => shot.alt) }
  await save(
    join(root, 'apps/worker/src/specimen.ts'),
    `// Generated by scripts/build-specimen.mjs. Do not edit.
/** The post, the EPUB layout its pages were drawn from, and what each page in /specimen shows. */
export const specimen = ${JSON.stringify(facts, null, 2)}
`,
  )
  console.log(`${pictures.length} pictures from the post are in dist/examples/specimen.epub:`)
  for (const path of pictures.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })))
    console.log(`  ${path}  ${files[path].length} bytes`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await build()
