import { mkdir, readFile, writeFile, rename, stat, rmdir } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import nodemailer from 'nodemailer'
import {
  deliver,
  prepareSend,
  schemas,
  emptyNewspaper,
  prepareNewspaper,
  manageNewspaper,
  newspaperDue,
  type Newspaper,
  type PreparedSend,
  type Attachment,
} from '@pressline/core'
import type { z } from 'zod'

type Config = z.infer<typeof schemas.configure>
const guide =
  'In Amazon Manage Your Content and Devices, open Preferences → Personal Document Settings. Copy your device address from Send-to-Kindle E-mail Settings into kindle_email. Under Approved Personal Document E-mail List, choose Add a new approved e-mail address and enter your actual sending address (AgentMail inbox, Resend or SMTP From). Save, then check your Kindle library and any verification email.'
function required(key: string) {
  const value = process.env[key]
  if (!value) throw new Error('Set ' + key + ' to use this provider')
  return value
}
async function load(path: string, fallback: unknown): Promise<unknown> {
  try {
    return JSON.parse(await readFile(path, 'utf8'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return fallback
    throw e
  }
}
// MCP clients pass paths straight through, without shell expansion.
const expand = (path: string) => resolve(path.replace(/^~(?=$|[\\/])/, homedir()))
async function store(path: string, value: unknown) {
  const tmp = path + '.' + crypto.randomUUID()
  await writeFile(tmp, JSON.stringify(value, null, 2), { mode: 0o600, flag: 'wx' })
  await rename(tmp, path)
}
async function send(file: Attachment, config: Config, kindleEmail: string) {
  switch (config.provider) {
    case 'agentmail':
      return deliver(file, {
        provider: 'agentmail',
        kindleEmail,
        apiKey: required('AGENTMAIL_API_KEY'),
        inboxId: required('AGENTMAIL_INBOX_ID'),
      })
    case 'resend':
      return deliver(file, {
        provider: 'resend',
        kindleEmail,
        apiKey: required('RESEND_API_KEY'),
        from: config.from_email ?? required('RESEND_FROM_EMAIL'),
      })
    case 'smtp': {
      const port = Number(process.env.SMTP_PORT ?? 587)
      const smtp = nodemailer.createTransport({
        host: required('SMTP_HOST'),
        port,
        secure: port === 465,
        requireTLS: port !== 465,
        auth: process.env.SMTP_USER
          ? { user: process.env.SMTP_USER, pass: required('SMTP_PASS') }
          : undefined,
        disableFileAccess: true,
        disableUrlAccess: true,
      })
      const { messageId } = await smtp.sendMail({
        from: config.from_email ?? required('SMTP_FROM_EMAIL'),
        to: kindleEmail,
        subject: file.title,
        text: 'Your Pressline edition is attached.',
        attachments: [{ filename: file.filename, content: Buffer.from(file.bytes) }],
      })
      return { messageId }
    }
    default:
      throw new Error('Configure a delivery provider first')
  }
}
export async function run(name: string, args: unknown, ifDue = false) {
  const home = expand(process.env.PRESSLINE_HOME ?? join(homedir(), '.pressline'))
  await mkdir(home, { recursive: true, mode: 0o700 })
  const settings = join(home, 'config.json'),
    historyPath = join(home, 'history.json')
  const config = schemas.configure.parse(await load(settings, { provider: 'dry_run' }))
  if (name === 'configure') {
    const { show_setup_guide, ...changes } = schemas.configure.parse(args)
    Object.assign(config, changes)
    await store(settings, config)
    return { ...config, setup_guide: show_setup_guide === false ? undefined : guide }
  }
  const history = await load(historyPath, [])
  if (!Array.isArray(history)) throw new Error('Expected a JSON array in history.json')
  if (name === 'list_recent_sends')
    return history.slice(0, schemas.list_recent_sends.parse(args).limit ?? 10)
  if (
    ['add_feed', 'remove_feed', 'list_feeds', 'set_digest_schedule', 'send_digest_now'].includes(
      name,
    )
  ) {
    const path = join(home, 'newspaper.json')
    const lock = path + '.lock'
    try {
      await mkdir(lock, { mode: 0o700 })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (Date.now() - (await stat(lock)).mtimeMs < 20 * 60_000)
        throw new Error('Another newspaper operation is running. Try again shortly.')
      await rmdir(lock)
      await mkdir(lock, { mode: 0o700 })
    }
    try {
      const state = (await load(path, emptyNewspaper())) as Newspaper
      if (name !== 'send_digest_now') {
        const result = await manageNewspaper(state, name, args)
        if (name !== 'list_feeds') await store(path, state)
        return result
      }
      const now = new Date()
      if (ifDue && !newspaperDue(state, now)) return { message: 'No issue due.' }
      const edition = await prepareNewspaper(state, args, now)
      if (!edition.file) return edition
      const result = await dispatch(edition.file, config, home, historyPath, history)
      if (result.provider !== 'dry_run') await store(path, edition.next)
      return { ...result, issue: edition.next.issue, failed: edition.failed }
    } finally {
      await rmdir(lock)
    }
  }
  const file = await prepareSend(name, args, {
    readFile: async (input) => {
      const path = expand(input)
      const info = await stat(path)
      if (!info.isFile() || info.size > 25000000)
        throw new Error('Expected a regular file up to 25 MB')
      return readFile(path)
    },
  })
  return dispatch(file, config, home, historyPath, history)
}

async function dispatch(
  file: PreparedSend,
  config: Config,
  home: string,
  historyPath: string,
  history: unknown[],
) {
  const provider = file.dry_run ? 'dry_run' : (config.provider ?? 'dry_run')
  const remote = provider !== 'dry_run' && provider !== 'save_to_disk'
  const recipient = file.kindle_email ?? config.kindle_email
  if (remote && !recipient) throw new Error('Configure kindle_email before sending')
  const path = file.save_path
    ? expand(file.save_path)
    : provider === 'save_to_disk'
      ? join(home, 'books', Date.now() + '-' + file.filename)
      : undefined
  if (path) {
    await mkdir(dirname(path), { recursive: true, mode: 0o700 })
    await writeFile(path, file.bytes, { flag: 'wx', mode: 0o600 })
  }
  const response = remote ? await send(file, config, recipient!) : undefined
  const entry = {
    created_at: new Date().toISOString(),
    provider,
    title: file.title,
    filename: file.filename,
    size: file.bytes.length,
    save_path: path,
    message_id: response?.messageId,
  }
  try {
    await store(historyPath, [entry, ...history].slice(0, 500))
  } catch {
    return { ...entry, warning: 'Completed, but history could not be saved.' }
  }
  return entry
}
