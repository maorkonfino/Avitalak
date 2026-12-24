import { getClientByEmail, normalizeEmail } from '../db/clients'
import type { Env } from '../env'
import { enqueue } from '../mail/outbox'
import { hmac } from './hash'
import { isAdminEmail } from './session'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const TTL = 10 * MINUTE
const MAX_ATTEMPTS = 5
const PER_EMAIL_HOUR = 5
const PER_IP_HOUR = 10
const PER_DAY = 60 // for strangers, so a flood cannot use up the day's email or lock out known people
const DAILY_EMAILS = 100

const hashCode = (env: Env, email: string, code: string) => hmac(env.SESSION_SECRET, `code:${email}:${code}`)

export async function requestCode(
  env: Env,
  rawEmail: string,
  ip: string,
  now: number,
): Promise<{ ok: true } | { ok: false; reason: 'wait' | 'limit' }> {
  const email = normalizeEmail(rawEmail)
  const sentToday = await env.DB.prepare(`SELECT count(*) AS n FROM outbox WHERE status = 'sent' AND sent_ms >= ?`)
    .bind(now - (now % (24 * HOUR)))
    .first<{ n: number }>()
  if (sentToday!.n >= DAILY_EMAILS) return { ok: false, reason: 'limit' }
  const known = isAdminEmail(env, email) || !!(await getClientByEmail(env.DB, email))

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0')
  // Checking and inserting in one statement, so parallel requests cannot all slip under a limit.
  const added = await env.DB.prepare(
    `INSERT INTO codes (email, code_hash, expires_ms, created_ms, ip)
     SELECT ?1, ?2, ?3, ?4, ?5
     WHERE NOT EXISTS (SELECT 1 FROM codes WHERE email = ?1 AND created_ms > ?6)
       AND (SELECT count(*) FROM codes WHERE email = ?1 AND created_ms > ?7) < ?9
       AND (SELECT count(*) FROM codes WHERE ip = ?5 AND created_ms > ?7) < ?10
       AND (?12 = 1 OR (SELECT count(*) FROM codes WHERE created_ms > ?8) < ?11)
     RETURNING id`,
  )
    .bind(email, await hashCode(env, email, code), now + TTL, now, ip, now - MINUTE, now - HOUR, now - 24 * HOUR,
      PER_EMAIL_HOUR, PER_IP_HOUR, PER_DAY, known ? 1 : 0)
    .first<{ id: number }>()
  if (!added) {
    const recent = await env.DB.prepare('SELECT 1 AS x FROM codes WHERE email = ? AND created_ms > ?').bind(email, now - MINUTE).first()
    return { ok: false, reason: recent ? 'wait' : 'limit' }
  }
  await enqueue(env.DB, [
    { to: email, priority: 0, subject: `קוד הכניסה שלך: ${code}`, body: `הקוד שלך: ${code}\n\nהקוד תקף ל-10 דקות. אם לא ביקשת אותו, אפשר להתעלם.` },
  ])
  return { ok: true }
}

export async function verifyCode(env: Env, rawEmail: string, code: string, now: number): Promise<boolean> {
  const email = normalizeEmail(rawEmail)
  // Counting the attempt and reading the hash in one statement closes the race between parallel guesses.
  const row = await env.DB.prepare(
    `UPDATE codes SET attempts = attempts + 1
     WHERE id = (SELECT id FROM codes WHERE email = ?1 ORDER BY id DESC LIMIT 1) AND attempts < ?2 AND expires_ms > ?3
     RETURNING id, code_hash`,
  )
    .bind(email, MAX_ATTEMPTS, now)
    .first<{ id: number; code_hash: string }>()
  if (!row || row.code_hash !== (await hashCode(env, email, code.trim()))) return false
  await env.DB.prepare('UPDATE codes SET expires_ms = 0 WHERE id = ?').bind(row.id).run()
  return true
}
