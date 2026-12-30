import { z } from 'zod'
import { json, type Env } from './env.js'
import { limitBurst, limitDaily, readJson } from './limits.js'

const value = z.string().max(256).nullish()
const visit = z.object({
  utm_source: value,
  utm_medium: value,
  utm_campaign: value,
  utm_content: value,
  utm_term: value,
  ref: value,
  twclid: value,
})

/** The ID a browser got from /api/track. Anything that is not one of ours is stored as null. */
export const visitId = z.uuid().nullish()

/** Records a tagged visit and returns the ID that later steps carry. */
export async function track(request: Request, env: Env) {
  await limitBurst(request, env, 'track')
  const v = visit.parse(await readJson(request))
  await limitDaily(request, env, 'track', 100)
  const id = crypto.randomUUID()
  await env.DB.prepare(
    `INSERT INTO utm_visits(visit_id,utm_source,utm_medium,utm_campaign,utm_content,utm_term,ref,twclid)
    VALUES(?,?,?,?,?,?,?,?)`,
  )
    .bind(
      id,
      ...[
        v.utm_source,
        v.utm_medium,
        v.utm_campaign,
        v.utm_content,
        v.utm_term,
        v.ref,
        v.twclid,
      ].map((text) => text ?? null),
    )
    .run()
  return json({ visit_id: id })
}

export type Step = 'signup' | 'checkout' | 'purchase' | 'first_send'

/** A statement that records the first time an account reaches a step. Repeats do nothing. */
export const reached = (env: Env, userId: string, step: Step) =>
  env.DB.prepare(
    `INSERT OR IGNORE INTO conversions(user_id,kind,environment,visit_id)
    SELECT u.id,?,CASE WHEN k.is_operator=1 THEN 'operator' ELSE k.billing_env END,u.visit_id
    FROM users u JOIN api_keys k ON k.user_id=u.id WHERE u.id=? LIMIT 1`,
  ).bind(step, userId)

/** For steps where losing a statistic matters less than failing the request. */
export async function note(env: Env, userId: string, step: Step) {
  try {
    await reached(env, userId, step).run()
  } catch (error) {
    console.error(error)
  }
}

const empty = () => ({
  visits: 0,
  x_clicks: 0,
  waitlist: 0,
  signups: 0,
  checkouts: 0,
  purchases: 0,
  first_sends: 0,
})

/**
 * Counts by utm_campaign. A step belongs to the campaign of the account's first tagged visit.
 * Test traffic is left out: operator keys, sandbox payments and campaigns starting with "test-".
 */
export async function report(url: URL, env: Env) {
  const { days, tests } = z
    .object({
      days: z.coerce.number().int().min(1).max(730).default(30),
      tests: z.enum(['0', '1']).default('0'),
    })
    .parse(Object.fromEntries(url.searchParams))
  const since = `-${days} days`
  const all = Number(tests)
  const real = `(?=1 OR coalesce(v.utm_campaign,'') NOT LIKE 'test-%')`
  const [visits, waitlist, steps] = await env.DB.batch<{
    campaign: string | null
    tagged: number
    kind?: string
    n: number
    clicks?: number
  }>([
    env.DB.prepare(
      `SELECT v.utm_campaign AS campaign, 1 AS tagged, count(*) AS n, count(v.twclid) AS clicks
      FROM utm_visits v WHERE v.created_at>=datetime('now',?) AND ${real} GROUP BY 1`,
    ).bind(since, all),
    env.DB.prepare(
      `SELECT v.utm_campaign AS campaign, v.visit_id IS NOT NULL AS tagged, count(*) AS n
      FROM waitlist w LEFT JOIN utm_visits v ON v.visit_id=w.visit_id
      WHERE w.created_at>=datetime('now',?) AND ${real} GROUP BY 1,2`,
    ).bind(since, all),
    env.DB.prepare(
      `SELECT v.utm_campaign AS campaign, v.visit_id IS NOT NULL AS tagged, c.kind, count(*) AS n
      FROM conversions c LEFT JOIN utm_visits v ON v.visit_id=c.visit_id
      WHERE c.created_at>=datetime('now',?) AND ${real} AND (?=1 OR (c.environment!='operator'
        AND (c.environment='production' OR c.kind='signup'))) GROUP BY 1,2,3`,
    ).bind(since, all, all),
  ])
  const campaigns = new Map<string, ReturnType<typeof empty>>()
  const row = (r: { campaign: string | null; tagged: number }) => {
    const name = r.campaign ?? (r.tagged ? '(no campaign)' : '(no tagged visit)')
    if (!campaigns.has(name)) campaigns.set(name, empty())
    return campaigns.get(name)!
  }
  for (const r of visits.results) {
    row(r).visits += r.n
    row(r).x_clicks += r.clicks ?? 0
  }
  for (const r of waitlist.results) row(r).waitlist += r.n
  const column = {
    signup: 'signups',
    checkout: 'checkouts',
    purchase: 'purchases',
    first_send: 'first_sends',
  } as const
  for (const r of steps.results) row(r)[column[r.kind as Step]] += r.n
  return json({
    days,
    includes_tests: !!all,
    campaigns: [...campaigns]
      .map(([utm_campaign, counts]) => ({ utm_campaign, ...counts }))
      .sort((a, b) => b.visits - a.visits || b.signups - a.signups),
  })
}
