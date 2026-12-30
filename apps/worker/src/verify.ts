import { prepareSend } from '@pressline/core'
import type { Env, User } from './env.js'
import { DAY, hash, reserve, wholeService } from './limits.js'

const minutes = 60
const maxAttempts = 5

export async function isVerified(env: Env, userId: string, email: string) {
  if (!email) return false
  const row = await env.DB.prepare(
    'SELECT 1 AS ok FROM recipients WHERE user_id=? AND email=? AND verified_at IS NOT NULL',
  )
    .bind(userId, email)
    .first()
  return !!row
}

/** Builds the short document that carries a new code. Returns a refusal message at a limit. */
export async function issueCode(env: Env, user: User, email: string) {
  if (!email) return 'Save your Kindle email first.'
  const refused = await reserve(env, [
    [
      'code-user',
      user.id,
      3,
      DAY,
      'This key has used its 3 verification emails for today. Try again tomorrow.',
    ],
    // Counted across accounts, so nobody can be sent a stream of codes they did not ask for.
    [
      'code-recipient',
      email,
      3,
      DAY,
      'This Kindle address has been sent 3 verification emails today. Try again tomorrow.',
    ],
    wholeService(env),
  ])
  if (refused) return refused
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0')
  await env.DB.prepare(
    `INSERT INTO recipients(user_id,email,code_hash,code_expires_ms,attempts) VALUES(?,?,?,?,0)
    ON CONFLICT(user_id,email) DO UPDATE SET
    code_hash=excluded.code_hash, code_expires_ms=excluded.code_expires_ms, attempts=0`,
  )
    .bind(
      user.id,
      email,
      await hash(env, codeText(user.id, email, code)),
      Date.now() + 60 * minutes * 1000,
    )
    .run()
  return prepareSend('send_article', {
    title: 'Pressline code ' + code,
    author: 'Pressline',
    content: `Your Pressline code is **${code}**.\n\nGive it to your agent to confirm that this Kindle is yours. It works for one hour.\n\nIf you did not ask for this, ignore it. Nothing else will be sent.`,
  })
}

export async function checkCode(env: Env, user: User, email: string, code: string) {
  if (!email) return false
  // Count the attempt first, so parallel guesses cannot pass the limit.
  const row = await env.DB.prepare(
    `UPDATE recipients SET attempts=attempts+1
    WHERE user_id=? AND email=? AND code_hash IS NOT NULL AND code_expires_ms>? AND attempts<?
    RETURNING code_hash`,
  )
    .bind(user.id, email, Date.now(), maxAttempts)
    .first<{ code_hash: string }>()
  if (!row || row.code_hash !== (await hash(env, codeText(user.id, email, code)))) return false
  await env.DB.prepare(
    `UPDATE recipients SET verified_at=CURRENT_TIMESTAMP, code_hash=NULL, code_expires_ms=NULL
    WHERE user_id=? AND email=?`,
  )
    .bind(user.id, email)
    .run()
  return true
}

const codeText = (userId: string, email: string, code: string) =>
  ['code', userId, email, code].join('|')
