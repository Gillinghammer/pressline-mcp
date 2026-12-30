// Saves the loops on /install as MP4 and poster files in apps/worker/public/install.
//   node scripts/install-loops/render.mjs            all three loops
//   node scripts/install-loops/render.mjs --stills   one still for each step, in the folder STILLS
// Needs ffmpeg and Chrome. Set CHROME to use another browser.
import { spawn, execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const fps = 30
const out = fileURLToPath(new URL('../../apps/worker/public/install/', import.meta.url))
const chrome =
  process.env.CHROME ??
  ['Google Chrome', 'Google Chrome Beta', 'Chromium']
    .map((name) => `/Applications/${name}.app/Contents/MacOS/${name}`)
    .find(existsSync)
if (!chrome) throw new Error('Chrome not found. Set CHROME to its path.')

async function open(loop) {
  const profile = mkdtempSync(join(tmpdir(), 'loops-'))
  const page = new URL('film.html', import.meta.url) + '?render=1&loop=' + loop
  const browser = spawn(
    chrome,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      '--user-data-dir=' + profile,
      '--allow-file-access-from-files',
      '--no-first-run',
      '--hide-scrollbars',
      '--force-color-profile=srgb',
      'about:blank',
    ],
    { stdio: ['ignore', 'ignore', 'pipe'] },
  )
  const port = await new Promise((resolve, reject) => {
    let log = ''
    browser.on('exit', () => reject(new Error('Chrome closed early. ' + log)))
    browser.stderr.on('data', (data) => {
      log += data
      const found = /127\.0\.0\.1:(\d+)/.exec(log)
      if (found) resolve(found[1])
    })
  })
  const target = await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: 'PUT' })
  const socket = new WebSocket((await target.json()).webSocketDebuggerUrl)
  await new Promise((resolve) => socket.addEventListener('open', resolve))
  const waiting = new Map()
  let id = 0
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data)
    waiting.get(message.id)?.(message)
    waiting.delete(message.id)
  })
  const send = async (method, params) => {
    const reply = await new Promise((resolve) => {
      waiting.set(++id, resolve)
      socket.send(JSON.stringify({ id, method, params }))
    })
    if (reply.error) throw new Error(method + ': ' + reply.error.message)
    return reply.result
  }
  const run = async (expression) => {
    const { result, exceptionDetails } = await send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
    })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description)
    return result.value
  }
  await send('Emulation.setDeviceMetricsOverride', {
    width: 1280,
    height: 960,
    deviceScaleFactor: 1,
    mobile: false,
  })
  await send('Page.navigate', { url: page })
  for (let tries = 0; !(await run('window.ready === true').catch(() => false)); tries++) {
    if (tries > 100) throw new Error('The page never became ready')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  return {
    run,
    shot: async (t) => {
      await run(`seek(${t})`)
      const { data } = await send('Page.captureScreenshot', { format: 'png' })
      return Buffer.from(data, 'base64')
    },
    close: async () => {
      const closed = new Promise((resolve) => browser.once('exit', resolve))
      browser.kill()
      await closed
      rmSync(profile, { recursive: true, force: true, maxRetries: 5 })
    },
  }
}

async function render(loop) {
  const film = await open(loop)
  try {
    if (process.argv.includes('--stills')) {
      const folder = process.env.STILLS
      if (!folder) throw new Error('Set STILLS to a folder')
      mkdirSync(folder, { recursive: true })
      const times = await film.run('steps.map((step) => step.from + step.d - 0.65)')
      for (const [i, t] of times.entries())
        writeFileSync(join(folder, `${loop}-${i + 1}.png`), await film.shot(t))
      return
    }
    const video = join(out, loop + '.mp4')
    const encoder = spawn(
      'ffmpeg',
      `-v error -y -f image2pipe -framerate ${fps} -c:v png -i - -an -c:v libx264 -preset veryslow -crf 24 -pix_fmt yuv420p -movflags +faststart`
        .split(' ')
        .concat(video),
      { stdio: ['pipe', 'inherit', 'inherit'] },
    )
    const encoded = new Promise((resolve, reject) =>
      encoder.on('exit', (code) => (code ? reject(new Error('ffmpeg failed')) : resolve())),
    )
    const frames = Math.round((await film.run('duration')) * fps)
    for (let i = 0; i < frames; i++)
      if (!encoder.stdin.write(await film.shot(i / fps)))
        await new Promise((resolve) => encoder.stdin.once('drain', resolve))
    encoder.stdin.end()
    await encoded
    // The first step with its button in reach says more than an empty first frame.
    execFileSync('ffmpeg', [
      '-v',
      'error',
      '-y',
      '-ss',
      '1.6',
      '-i',
      video,
      '-frames:v',
      '1',
      '-vf',
      'format=gray',
      join(out, loop + '.png'),
    ])
    console.log(loop, frames / fps + 's')
  } finally {
    await film.close()
  }
}

mkdirSync(out, { recursive: true })
await Promise.all(['claude', 'chatgpt', 'kindle'].map(render))
