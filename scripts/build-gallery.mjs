// Draws the Kindle pages on the landing page. Real content goes through the same code as the tools
// people use, and one page of each finished book becomes a picture in the 16 grays of an e-ink screen.
// Run `npm run gallery` after changing EPUB layout or styles, or pass names to redraw only those:
// `npm run gallery -- digest maze`. It needs the web and chrome-headless-shell. The books are left in
// dist/examples/gallery for a closer look. Where the content comes from is in gallery/sources.json.
import {
  buildDigestEpub,
  buildSingleArticleEpub,
  emptyNewspaper,
  markdownToArticle,
  prepareNewspaper,
  prepareSend,
  processImage,
} from '@pressline/core'
import { unzipSync, unzlibSync } from 'fflate'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as art from './gallery/art.mjs'
import { png } from './png.mjs'

const local = (name) => new URL('gallery/' + name, import.meta.url)
const sources = JSON.parse(await readFile(local('sources.json'), 'utf8'))
// The size of the screen in CSS pixels. Pictures are saved at twice that for sharp displays.
const [width, height] = [364, 485]

const drawing = (name, title) => () =>
  prepareSend('send_file', {
    filename: name + '.svg',
    title,
    base64_content: Buffer.from(art[name]()).toString('base64'),
  })
const written = (name, details) => async () =>
  prepareSend(
    'send_article',
    { ...details, content: await readFile(local(name + '.md'), 'utf8') },
    // Pictures in an article come from the web. This one is not published, so hand it over here.
    { fetch: async () => new Response(art.fox()) },
  )

/**
 * The pages to show, in order. `make` builds the book. `chapter` and `find` pick the page. An alt that is
 * a function gets the words on the page, for content that changes.
 */
const tiles = [
  {
    id: 'digest',
    label: 'Daily digest',
    chapter: 'cover',
    alt: (words) => 'The front page of a newspaper. ' + words,
    async make() {
      const state = { ...emptyNewspaper(), feeds: sources.feeds }
      state.schedule.timezone = 'America/New_York'
      const { file, failed } = await prepareNewspaper(state, {}, new Date())
      if (failed.length) throw new Error('Could not read ' + failed.join(', '))
      return file
    },
  },
  {
    id: 'diagram',
    label: 'Diagram',
    find: 'img',
    alt: 'A diagram of how an e-ink screen works. Below one enlarged letter, three round capsules hold white and black ink. The ink at the top of each makes the pixel white, gray or black.',
    make: drawing('diagram', 'How an e-ink screen works'),
  },
  {
    id: 'substack',
    label: 'Substack post',
    alt: 'The first page of a Substack post by Jakob Steffen, AI hyperscalers in penultimate phase of the Minsky cycle.',
    make: () => prepareSend('send_url', { url: sources.substack.url }),
  },
  {
    id: 'wireframe',
    label: 'Wireframe',
    find: 'img',
    alt: 'A wireframe of two phone screens. A list of saved stories leads to one article with a Send to Kindle button.',
    make: drawing('wireframe', 'Reading app, first sketch'),
  },
  {
    id: 'research',
    label: 'Competitor research',
    alt: 'A research report called Three Kindle tools. A table compares how Pressline, Send to Kindle and Instapaper work and what they cost.',
    make: written('research', { title: 'Three Kindle tools', source: 'Research' }),
  },
  {
    id: 'story',
    label: 'Bedtime story',
    alt: 'A bedtime story called The Fox Who Borrowed the Moon. In the picture, a fox on a hill holds the moon on a string.',
    make: written('story', { title: 'The Fox Who Borrowed the Moon', source: 'Bedtime story' }),
  },
  {
    id: 'podcast',
    label: 'Podcast summary',
    alt: 'A summary of a NASA podcast about teaching astronauts geology. It opens with a quote from Angela Garcia: rocks can tell a story, and I could be a storyteller.',
    make: written('podcast', {
      title: 'How to read a Moon rock',
      author: 'Episode 449, Artemis Geology Training',
      source: 'Houston We Have a Podcast',
      source_url: sources.podcast,
    }),
  },
  {
    id: 'maze',
    label: 'Even a maze',
    find: 'img',
    alt: 'A maze that fills the page, from Start at the top left to Finish at the bottom right.',
    make: drawing('maze', 'A maze for the train'),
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
  const options = { date: new Date('2026-12-30'), fetch: async () => new Response(square) }
  const books = [
    await buildSingleArticleEpub(article, options),
    await buildDigestEpub([article], { ...options, issueNumber: 1 }),
  ]
  const hash = createHash('sha256')
  for (const book of books)
    for (const [path, bytes] of Object.entries(unzipSync(book)))
      if (/\.(css|xhtml|svg)$/.test(path)) hash.update(path).update(bytes)
  return hash.digest('hex').slice(0, 16)
}

/** Runs in the browser. Lays the chapters out in columns, one a page, and shows the page asked for. */
function openPage({ width, chapters, chapter, find }) {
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

/** One page of a book, as a picture. The files stay in `folder`. */
async function picture(root, folder, book, { chapter = 'article-01', find }) {
  const files = unzipSync(book)
  await save(folder + '.epub', book)
  for (const [path, bytes] of Object.entries(files)) await save(join(folder, path), bytes)
  // In reading order, so the page numbers are the ones a reader sees.
  const chapters = ['cover', 'nav', 'intro', 'article-01'].filter(
    (name) => files[`OEBPS/${name}.xhtml`],
  )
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
onload = () => openPage(${JSON.stringify({ width, chapters, chapter, find })})</script>`,
  )
  const shot = folder + '.png'
  const args = ['scripts/share-card/render.sh', pathToFileURL(reader).href, shot]
  execFileSync('sh', [...args, `${width},${height}`, '2'], {
    cwd: root,
    stdio: ['ignore', 'ignore', 'pipe'],
  })
  const cover = new TextDecoder().decode(files['OEBPS/images/cover.svg'])
  const words = [...cover.matchAll(/<text[^>]*>([^<]+)/g)].map(([, line]) => line).join(' ')
  return { drawn: sixteenGrays(await readFile(shot)), words }
}

async function build(only) {
  const root = fileURLToPath(new URL('..', import.meta.url))
  const file = join(root, 'apps/worker/src/gallery.ts')
  const earlier = await readFile(file, 'utf8').then(
    (code) => JSON.parse(code.slice(code.indexOf('= {') + 2)).tiles,
    () => [],
  )
  const facts = []
  for (const { id, label, alt, make, ...page } of tiles) {
    const before = earlier.find((tile) => tile.id === id)
    if (only.length && !only.includes(id) && before) {
      facts.push(before)
      continue
    }
    const folder = join(root, 'dist/examples/gallery', id)
    const { drawn, words } = await picture(root, folder, (await make()).bytes, page)
    await save(join(root, `apps/worker/public/gallery/${id}.png`), drawn)
    facts.push({ id, label, alt: typeof alt === 'function' ? alt(words) : alt })
    console.log(`${id}  ${drawn.length} bytes`)
  }
  const { url, author, license, licenseUrl } = sources.substack
  await save(
    file,
    `// Generated by scripts/build-gallery.mjs. Do not edit.
/** The EPUB layout the pages were drawn from, what each page in /gallery shows, and a credit we owe. */
export const gallery = ${JSON.stringify({ built: await fingerprint(), tiles: facts, credit: { url, author, license, licenseUrl } }, null, 2)}
`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await build(process.argv.slice(2))
