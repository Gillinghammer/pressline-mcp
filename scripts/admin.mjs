// Operator commands for the hosted service. Reads PRESSLINE_ADMIN_TOKEN from the environment, or
// from ~/.config/pressline/admin.env.
//   node scripts/admin.mjs report [--days 30] [--tests]
//   node scripts/admin.mjs operator-key you@test-inbox [--visit ID]   saves the key, never prints it
import { appendFileSync, chmodSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'

const file = join(homedir(), '.config/pressline/admin.env')
const saved = () => {
  try {
    return /^PRESSLINE_ADMIN_TOKEN=(\S+)$/m.exec(readFileSync(file, 'utf8'))?.[1]
  } catch {}
}
const token = process.env.PRESSLINE_ADMIN_TOKEN ?? saved()
const origin = process.env.PRESSLINE_URL ?? 'https://presslinemcp.com'
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    days: { type: 'string', default: '30' },
    tests: { type: 'boolean', default: false },
    visit: { type: 'string' },
  },
})
const [command, address] = positionals

async function api(path, body) {
  const response = await fetch(origin + '/api/admin/' + path, {
    method: body ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const result = await response.json()
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${result.error}`)
  return result
}

if (!token) {
  console.error('Set PRESSLINE_ADMIN_TOKEN or add it to ' + file)
  process.exitCode = 1
} else if (command === 'report') {
  const query = new URLSearchParams({ days: values.days, tests: values.tests ? '1' : '0' })
  const { campaigns } = await api('attribution?' + query)
  if (campaigns.length) console.table(campaigns)
  else console.log(`No campaign activity in the last ${values.days} days.`)
} else if (command === 'operator-key' && address) {
  const key = await api('operator-keys', { kindle_email: address, visit_id: values.visit })
  appendFileSync(file, `PRESSLINE_OPERATOR_KEY=${key.api_key}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
  console.log(`Saved PRESSLINE_OPERATOR_KEY for account ${key.user_id} to ${file}`)
} else {
  console.error('Usage: admin.mjs report [--days 30] [--tests] | operator-key ADDRESS [--visit ID]')
  process.exitCode = 1
}
