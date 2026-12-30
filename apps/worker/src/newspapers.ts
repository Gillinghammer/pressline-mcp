import { emptyNewspaper, newspaperDue, type Newspaper } from '@pressline/core'
import { HttpError, type Env, type User } from './env.js'
import { scheduledUser } from './keys.js'

// Serialize edits, manual delivery and cron per account. Interrupted workers lose the lease.
export async function withNewspaper<T>(
  env: Env,
  id: string,
  work: (state: Newspaper, save: (next: Newspaper) => Promise<void>) => Promise<T>,
) {
  const now = Date.now()
  const lease = now + 20 * 60_000
  const row = await env.DB.prepare(
    `INSERT INTO newspapers(user_id,lease_until) VALUES(?,?)
     ON CONFLICT(user_id) DO UPDATE SET lease_until=excluded.lease_until
     WHERE newspapers.lease_until<=? RETURNING state`,
  )
    .bind(id, lease, now)
    .first<{ state: string }>()
  if (!row) throw new HttpError(409, 'Another newspaper operation is running. Try again shortly.')
  try {
    return await work({ ...emptyNewspaper(), ...JSON.parse(row.state) }, async (next) => {
      await env.DB.prepare('UPDATE newspapers SET state=? WHERE user_id=? AND lease_until=?')
        .bind(JSON.stringify(next), id, lease)
        .run()
    })
  } finally {
    await env.DB.prepare('UPDATE newspapers SET lease_until=0 WHERE user_id=? AND lease_until=?')
      .bind(id, lease)
      .run()
  }
}

export async function sendDue(env: Env, now: Date, send: (user: User) => Promise<unknown>) {
  let cursor = ''
  while (true) {
    const rows = await env.DB.prepare(
      `SELECT user_id, json_remove(state,'$.seen') AS state FROM newspapers
       WHERE json_extract(state,'$.schedule.enabled')=1
       AND user_id>? ORDER BY user_id LIMIT 50`,
    )
      .bind(cursor)
      .all<{ user_id: string; state: string }>()
    for (const row of rows.results) {
      cursor = row.user_id
      try {
        if (!newspaperDue(JSON.parse(row.state), now)) continue
        const user = await scheduledUser(env, row.user_id)
        if (user?.kindle_email) await send(user)
      } catch {
        console.warn('Scheduled newspaper skipped or failed')
      }
    }
    if (rows.results.length < 50) break
  }
}
