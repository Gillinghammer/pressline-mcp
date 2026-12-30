import { prepareSend } from '@pressline/core'
import { mkdir, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
const directory = process.argv[2] ?? 'dist/examples'
await mkdir(directory, { recursive: true })
const article = {
  title: 'A page that travels',
  source: 'Pressline Lab',
  author: 'Pressline',
  content:
    '## The train test\n\nClose the laptop, switch off the radio and step onto the train. What should a page still be able to do?\n\nIt should tell you who wrote it, keep its figures beside their captions and let you skip straight to the part you marked.\n\n## The return trip\n\nA link back to the web edition lets you check for revisions when you reconnect.',
}
const digest = {
  title: 'The Offline Reader',
  issue_label: 'December 2026',
  items: [
    article,
    {
      title: 'Type in black & white',
      source: 'Design Notes',
      format: 'html',
      content:
        '<h2>On the small screen</h2><p>Read the smallest label first.<br>Can you still tell the two series apart?</p><hr><table><tr><th>Series</th><th>Mark</th></tr><tr><td>A</td><td>Solid</td></tr><tr><td>B</td><td>Dashed</td></tr></table><script>ignored()</script>',
    },
  ],
}
const design = {
  title: 'Rhythm study',
  filename: 'rhythm.svg',
  notes: 'One unit of white space separates each pair of bars.',
  base64_content: Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 400" width="600" height="400"><rect width="600" height="400" fill="white"/>' +
      Array.from(
        { length: 10 },
        (_, i) =>
          '<rect x="' +
          (20 + i * 56) +
          '" y="' +
          (320 - i * 30) +
          '" width="28" height="' +
          (40 + i * 30) +
          '" fill="#222"/>',
      ).join('') +
      '</svg>',
  ).toString('base64'),
}
for (const [name, args] of [
  ['send_article', article],
  ['send_digest', digest],
  ['send_file', design],
]) {
  const file = await prepareSend(name, args)
  const path = join(directory, file.filename)
  await writeFile(path, file.bytes)
  execFileSync('epubcheck', [path, '--failonwarnings'], { stdio: 'inherit' })
}
