import { it, expect } from 'vitest'
import { mkdtemp, rm, readFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js'
import { fileURLToPath } from 'node:url'
it('negotiates stdio, saves an edition, and reads history', async () => {
  const home = await mkdtemp(join(tmpdir(), 'pressline-'))
  const client = new Client({ name: 'test', version: '1' })
  try {
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [fileURLToPath(new URL('../dist/index.js', import.meta.url))],
        env: { PRESSLINE_HOME: home, HOME: home, USERPROFILE: home },
      }),
    )
    expect((await client.listTools()).tools.map((tool) => tool.name)).toEqual(
      expect.arrayContaining([
        'add_feed',
        'remove_feed',
        'list_feeds',
        'set_digest_schedule',
        'send_digest_now',
      ]),
    )
    const call = async (name: string, args = {}) => {
      const result = await client.callTool({ name, arguments: args })
      expect(result.isError).toBeFalsy()
      return JSON.parse((result.content as { text: string }[])[0].text)
    }
    expect((await call('configure', { provider: 'save_to_disk' })).setup_guide).toContain(
      'Approved Personal Document',
    )
    const send = await call('send_article', { title: 'Test', content: '## Hello' })
    expect((await readFile(send.save_path)).length).toEqual(send.size)
    expect((await call('list_recent_sends'))[0]).toEqual(send)
    const saved = await call('send_article', { title: 'B', content: 'b', save_path: '~/b.epub' })
    expect(saved.save_path).toBe(join(home, 'b.epub'))
  } finally {
    await client.close()
    await rm(home, { recursive: true, force: true })
  }
})

it('keeps a daily issue across CLI runs and skips a second delivery', async () => {
  const home = await mkdtemp(join(tmpdir(), 'pressline-cron-'))
  const { writeFile, readdir } = await import('node:fs/promises')
  const { execFileSync } = await import('node:child_process')
  try {
    await writeFile(join(home, 'config.json'), JSON.stringify({ provider: 'save_to_disk' }))
    const stub = join(home, 'fetch.cjs')
    await writeFile(
      stub,
      `globalThis.fetch = async () => new Response('<rss><channel><item><title>Hello</title><description>A story.</description></item></channel></rss>')`,
    )
    const run = () =>
      JSON.parse(
        execFileSync(
          process.execPath,
          [
            '--require',
            stub,
            fileURLToPath(new URL('../dist/index.js', import.meta.url)),
            'digest',
            '--if-due',
          ],
          { env: { PRESSLINE_HOME: home }, encoding: 'utf8' },
        ),
      )
    expect(run()).toMatchObject({ message: 'No issue due.' })
    await writeFile(
      join(home, 'newspaper.json'),
      JSON.stringify({
        feeds: ['https://example.org/feed'],
        issue: 0,
        seen: [],
        lastSent: '',
        schedule: { enabled: true, time: new Date().toISOString().slice(11, 16), timezone: 'UTC' },
      }),
    )
    expect(run()).toMatchObject({ provider: 'save_to_disk', issue: 1 })
    expect(run()).toMatchObject({ message: 'No issue due.' })
    expect(await readdir(join(home, 'books'))).toHaveLength(1)
  } finally {
    await rm(home, { recursive: true, force: true })
  }
})
