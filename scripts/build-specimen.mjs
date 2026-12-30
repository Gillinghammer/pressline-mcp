// Builds the landing page specimen from a real edition, so the preview always
// shows what the EPUB builder writes. Run `npm run specimen` after changing it.
import { prepareSend } from '@pressline/core'
import { strFromU8, unzipSync } from 'fflate'
import { writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

// Drawn in red and green on purpose. The builder converts the paint to gray.
const figure = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="380" viewBox="0 0 600 380">
<rect width="600" height="380" fill="white"/>
<g stroke="#cccccc" stroke-width="1"><line x1="20" y1="60" x2="580" y2="60"/><line x1="20" y1="145" x2="580" y2="145"/><line x1="20" y1="230" x2="580" y2="230"/></g>
<line x1="20" y1="315" x2="580" y2="315" stroke="#333333" stroke-width="2"/>
<polyline points="20,290 130,262 240,240 350,170 460,128 560,84" fill="none" stroke="#c0392b" stroke-width="7" stroke-linejoin="round" stroke-linecap="round"/>
<polyline points="20,120 130,150 240,142 350,205 460,236 560,262" fill="none" stroke="#2e7d32" stroke-width="7" stroke-dasharray="4 14" stroke-linejoin="round" stroke-linecap="round"/>
<text x="560" y="62" text-anchor="end" font-family="sans-serif" font-size="25" fill="#c0392b">Drawn in red</text>
<text x="560" y="300" text-anchor="end" font-family="sans-serif" font-size="25" fill="#2e7d32">Drawn in green</text>
<text x="20" y="355" font-family="sans-serif" font-size="22" fill="#333333">Week 1</text>
<text x="580" y="355" text-anchor="end" font-family="sans-serif" font-size="22" fill="#333333">Week 6</text>
</svg>`

const edition = {
  title: 'Reading in Grayscale',
  subtitle: 'A specimen edition',
  issue_label: 'December 2026',
  items: [
    {
      title: 'Two colors, one gray',
      source: 'Charts',
      author: 'Pressline',
      format: 'html',
      content: `<p>A chart that works on a laptop can fail on a Kindle. Most Kindles show gray, and the conversion only keeps brightness.</p>
<h2>Where the difference goes</h2>
<p>Take a brick red and a leaf green of similar brightness. On a scale from 0 to 255, the red in the figure below converts to 96. The green converts to 93. A reader has no chance of telling them apart by shade.</p>
<figure><img src="https://specimen.example.org/lines.svg" alt="Line chart with one solid rising line and one dotted falling line, both in nearly the same gray"><figcaption>The red line and the green line land three steps apart. The dots do the work that color did.</figcaption></figure>
<h2>What to draw instead</h2>
<p>Give each series its own line pattern and write its name beside it. The reader can then skip the legend.</p>
<blockquote>Print a chart in black and white before you publish it.</blockquote>
<p>The same check helps readers who cannot distinguish red from green.</p>`,
    },
    {
      title: 'How a page stays on the screen',
      source: 'Hardware',
      author: 'Pressline',
      format: 'html',
      content: `<p>An e-ink screen uses power when the page changes. Once the page is drawn, the picture stays there without any.</p>
<h2>Particles in a capsule</h2>
<p>The screen is filled with tiny capsules. Each one holds white and black particles that carry opposite charges. A voltage pulls one color to the surface and leaves it there.</p>
<h2>Why the page flashes</h2>
<p>Some particles lag behind and leave a faint ghost of the last page. A full refresh drives the whole screen to black and back, which clears it.</p>`,
    },
    {
      title: 'Let the reader pick the type',
      source: 'Typesetting',
      author: 'Pressline',
      format: 'html',
      content: `<p>Every Kindle has a control for type size, and people use it. A book that fixes its text in points takes that choice away.</p>
<h2>Relative sizes</h2>
<p>This edition sets headings and captions in ems. When you raise the body size, they grow with it.</p>
<h2>Room for long words</h2>
<p>Links and code can be wider than a small screen. The stylesheet lets them break onto a second line.</p>`,
    },
    {
      title: 'Follow the link back',
      source: 'References',
      author: 'Pressline',
      format: 'html',
      content: `<p>Web articles get corrected after they are published. An offline copy cannot know that.</p>
<h2>Keep the address</h2>
<p>When an article comes from the web, its original link sits under the headline. Open it once you are back online to check for changes.</p>`,
    },
  ],
}

export async function buildSpecimen() {
  const { bytes } = await prepareSend('send_digest', edition, {
    fetch: async () => new Response(figure),
  })
  const files = unzipSync(bytes)
  const read = (path) => strFromU8(files['OEBPS/' + path])
  const image = (path) =>
    'data:image/svg+xml;base64,' + Buffer.from(files['OEBPS/' + path]).toString('base64')
  const page = (name) => {
    const body = /<body>([\s\S]*)<\/body>/.exec(read(name + '.xhtml'))[1]
    // Every chapter shares one document here, so give IDs and links a chapter prefix.
    const html = body
      .replace(/ epub:type="[^"]*"/g, '')
      .replace(/ id="([^"]+)"/g, ` id="book-${name}-$1"`)
      .replace(/ href="([\w-]+)\.xhtml(?:#([^"]+))?"/g, (_, file, id) =>
        id ? ` href="#book-${file}-${id}"` : ` href="#book-${file}"`,
      )
      .replace(/ src="(images\/[^"]+)"/g, (_, path) => ` src="${image(path)}"`)
    return { name, html }
  }
  const specimen = {
    styles: read('styles.css')
      .replace(/^body \{/m, '& {')
      .trim(),
    pages: ['cover', 'nav', 'intro', ...edition.items.map((_, i) => 'article-0' + (i + 1))].map(
      page,
    ),
  }
  return `// Generated by scripts/build-specimen.mjs. Do not edit.\nexport const specimen = ${JSON.stringify(specimen, null, 2)}\n`
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const path = new URL('../apps/worker/src/specimen.ts', import.meta.url)
  await writeFile(path, await buildSpecimen())
}
