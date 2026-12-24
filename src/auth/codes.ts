import { normalizeEmail } from '../db/clients'
import type { Env } from '../env'
import { enqueue } from '../mail/outbox'
import { hmac } from './hash'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const TTL = 10 * MINUTE
const MAX_ATTEMPTS = 5
const PER_EMAIL_HOUR = 5
const PER_IP_HOUR = 10
const PER_DAY = 60 // of the 100 emails a day, so a flood cannot silence appointment mail

const hashCode = (env: Env, email: string, code: string) => hmac(env.SESSION_SECRET, `code:${email}:${code}`)

export async function requestCode(
  env: Env,
  rawEmail: string,
  ip: string,
  now: number,
): Promise<{ ok: true } | { ok: false; reason: 'wait' | 'limit' }> {
  const email = normalizeEmail(rawEmail)
  const used = (await env.DB.prepare(
    `SELECT
       count(*) FILTER (WHERE email = ?1 AND created_ms > ?3) AS recent,
       count(*) FILTER (WHERE email = ?1 AND created_ms > ?4) AS by_email,
       count(*) FILTER (WHERE ip = ?2 AND created_ms > ?4) AS by_ip,
       count(*) AS by_day
     FROM codes WHERE created_ms > ?5`,
  )
    .bind(email, ip, now - MINUTE, now - HOUR, now - 24 * HOUR)
    .first<{ recent: number; by_email: number; by_ip: number; by_day: number }>())!
  if (used.recent > 0) return { ok: false, reason: 'wait' }
  if (used.by_email >= PER_EMAIL_HOUR || used.by_ip >= PER_IP_HOUR || used.by_day >= PER_DAY) return { ok: false, reason: 'limit' }

  const code = String(crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000).padStart(6, '0')
  await env.DB.prepare('INSERT INTO codes (email, code_hash, expires_ms, created_ms, ip) VALUES (?, ?, ?, ?, ?)')
    .bind(email, await hashCode(env, email, code), now + TTL, now, ip)
    .run()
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
