import type { Env } from '../env'
import { gmailConfigured, gmailConnection, gmailSender } from './gmail'
import { RetryLater, send } from './resend'

/** 0 = sign-in codes, 1 = appointment mail, 2 = messages to many clients. */
export type Mail = { to: string; subject: string; body: string; priority: 0 | 1 | 2; dedupeKey?: string }

const DAILY_LIMIT = 300 // below what Gmail allows her, which her own mail shares
const BULK_LIMIT = 200 // the rest of the day is reserved for codes and appointments
const PAUSE_MS = 120 // Resend accepts about 10 requests a second, and Gmail more
const PER_RUN = 20 // stays inside the free plan's per-invocation limits
const STUCK_MS = 10 * 60_000

export async function enqueue(db: D1Database, mails: Mail[]): Promise<void> {
  if (!mails.length) return
  // One statement however many messages, to stay inside the query limit.
  await db
    .prepare(
      `INSERT OR IGNORE INTO outbox (priority, to_email, subject, body, dedupe_key, created_ms)
       SELECT value ->> 'priority', value ->> 'to', value ->> 'subject', value ->> 'body', value ->> 'dedupeKey', ?2
       FROM json_each(?1)`,
    )
    .bind(JSON.stringify(mails), Date.now())
    .run()
}

export async function flush(env: Env, now: number): Promise<number> {
  const dayStart = now - (now % 86_400_000)
  // Claiming in one statement means two overlapping runs never take the same row.
  const { results } = await env.DB.prepare(
    `WITH used(n) AS (
       SELECT count(*) FROM outbox WHERE (status = 'sent' AND sent_ms >= ?1) OR (status = 'sending' AND claimed_ms >= ?3)
     ),
     next AS (
       SELECT id, priority, row_number() OVER (ORDER BY priority, id) AS place FROM outbox
       WHERE status = 'queued' OR (status = 'sending' AND claimed_ms < ?3)
     )
     UPDATE outbox SET status = 'sending', claimed_ms = ?2
     WHERE id IN (
       SELECT next.id FROM next, used
       WHERE next.place <= ?4 AND used.n + next.place <= CASE next.priority WHEN 2 THEN ?6 ELSE ?5 END
     )
     RETURNING id, priority, to_email, subject, body`,
  )
    .bind(dayStart, now, now - STUCK_MS, PER_RUN, DAILY_LIMIT, BULK_LIMIT)
    .all<{ id: number; priority: number; to_email: string; subject: string; body: string }>()

  results.sort((a, b) => a.priority - b.priority || a.id - b.id)
  // Her Gmail once connected; Resend otherwise. Looked up once, to stay inside the query limit.
  const gmail = results.length && gmailConfigured(env) ? await gmailConnection(env.DB) : null
  const deliver = gmail ? gmailSender(env, gmail) : (mail: Parameters<typeof send>[1]) => send(env, mail)
  let sent = 0
  for (const [i, row] of results.entries()) {
    try {
      // Waiting costs no CPU time.
      if (i > 0 && (gmail || env.RESEND_API_KEY)) await new Promise((done) => setTimeout(done, PAUSE_MS))
      await deliver({ to: row.to_email, subject: row.subject, body: row.body })
      await env.DB.prepare(`UPDATE outbox SET status = 'sent', sent_ms = ?, error = NULL,
        body = CASE WHEN priority = 0 THEN '' ELSE body END, subject = CASE WHEN priority = 0 THEN '' ELSE subject END WHERE id = ?`).bind(now, row.id).run()
      sent++
    } catch (e) {
      if (e instanceof RetryLater) {
        // Put this and the rest back without using up an attempt; the next run tries again.
        await env.DB.prepare(`UPDATE outbox SET status = 'queued', error = ?2 WHERE id IN (SELECT value FROM json_each(?1))`)
          .bind(JSON.stringify(results.slice(i).map((r) => r.id)), String(e))
          .run()
        break
      }
      await env.DB.prepare(
        `UPDATE outbox SET attempts = attempts + 1, error = ?, status = CASE WHEN attempts >= 2 THEN 'failed' ELSE 'queued' END WHERE id = ?`,
      )
        .bind(String(e), row.id)
        .run()
    }
  }
  return sent
}
