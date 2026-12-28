/*
 * A text message beside each email to a client, through TextMe and from her own number. Off until the
 * account's two secrets are set. It has its own queue: the two have separate limits and fail differently.
 */
import type { Env } from '../env'
import { CONTACT } from '../lib/text'

export type Sms = { phone: string; body: string; priority?: 1 | 2; dedupeKey?: string }

const URL = 'https://my.textme.co.il/api'
export const SMS_SENDER = CONTACT.phone.replace(/\D/g, '')
/** The longest message TextMe accepts. */
export const SMS_MAX_LENGTH = 1005
const DAILY_LIMIT = 200 // a guard on what a mistake could cost
const PER_RUN = 8 // shares the free plan's per-invocation limits with the email
const STALE_MS = 24 * 3_600_000 // a reminder a day late is worse than none
const STUCK_MS = 10 * 60_000
/** Nothing wrong with the message: the account, its credit or the hour. It waits. */
const WAIT = new Set([3, 4, 5, 6, 10, 11, 503, 511, 515, 999])

export const smsConfigured = (env: Env) => !!(env.TEXTME_USERNAME && env.TEXTME_TOKEN)

export function localMobile(phone: string): string | null {
  const digits = phone.replace(/\D/g, '').replace(/^972/, '0')
  return /^05\d{8}$/.test(digits) ? digits : null
}

export async function queueSms(env: Env, messages: Sms[]): Promise<number> {
  if (!smsConfigured(env)) return 0
  const rows = messages.flatMap((m) => {
    const phone = localMobile(m.phone)
    return phone && m.body.length <= SMS_MAX_LENGTH ? [{ ...m, phone, priority: m.priority ?? 1 }] : []
  })
  if (!rows.length) return 0
  const { meta } = await env.DB.prepare(
    `INSERT OR IGNORE INTO sms (priority, phone, body, dedupe_key, created_ms)
     SELECT value ->> 'priority', value ->> 'phone', value ->> 'body', value ->> 'dedupeKey', ?2 FROM json_each(?1)`,
  )
    .bind(JSON.stringify(rows), Date.now())
    .run()
  return meta.changes
}

/** Asks TextMe to send one message. A status of 0 means it was accepted. */
export function sendSms(env: Env, phone: string, message: string): Promise<{ status: number; message: string; shipment_id?: string }> {
  return ask(env, 'sms', { source: SMS_SENDER, destinations: { phone }, message })
}

/** One request to TextMe: the kind of request is the name of the outer element. */
async function ask<T>(env: Env, kind: string, fields: object): Promise<T> {
  const res = await fetch(URL, {
    method: 'POST',
    headers: { authorization: `Bearer ${env.TEXTME_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ [kind]: { user: { username: env.TEXTME_USERNAME }, ...fields } }),
    signal: AbortSignal.timeout(10_000),
  })
  return res.json()
}

type Answer = { status: number; message?: string }
export type Delivery = { shipment_id: string; status: string; message_he?: string }

const stamp = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Jerusalem', day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
})
const textmeTime = (ms: number) => stamp.format(ms).replace(',', '')

/** Reads something from TextMe; a failure comes back as a status and reason, like its own. */
const read = <T extends object>(env: Env, kind: string, fields: object) =>
  ask<Answer & T>(env, kind, fields).catch((e) => ({ status: -1, message: String(e) }) as Answer & T)
const reason = (a: Answer) => (a.status === 0 ? undefined : `${a.status}: ${a.message}`)

export async function smsBalance(env: Env) {
  const answer = await read<{ balance: string }>(env, 'balance', {})
  return { balance: answer.status === 0 ? answer.balance : undefined, error: reason(answer) }
}

/** The last week's delivery reports, by shipment. TextMe allows at most a week in one request. */
export async function smsDeliveries(env: Env, now: number) {
  const answer = await read<{ transactions: Delivery[] }>(env, 'dlrByDate', {
    transactions: { external_id: 'null' },
    from: textmeTime(now - 7 * 86_400_000 + 3_600_000),
    to: textmeTime(now),
  })
  return {
    deliveries: new Map((answer.status === 0 ? (answer.transactions ?? []) : []).map((t) => [String(t.shipment_id), t])),
    error: reason(answer),
  }
}

const remember = (db: D1Database, error: string) =>
  db.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('smsError', ?)").bind(error).run()

export async function flushSms(env: Env, now: number): Promise<number> {
  if (!smsConfigured(env)) return 0
  await env.DB.prepare("UPDATE sms SET status = 'failed', error = 'לא נשלחה תוך יום' WHERE status = 'queued' AND created_ms < ?")
    .bind(now - STALE_MS)
    .run()
  // A run that died while sending may have sent these, so they are not sent again.
  await env.DB.prepare("UPDATE sms SET status = 'failed', error = 'ייתכן שלא נשלחה' WHERE status = 'sending' AND claimed_ms < ?")
    .bind(now - STUCK_MS)
    .run()
  const { results } = await env.DB.prepare(
    `UPDATE sms SET status = 'sending', claimed_ms = ?1
     WHERE id IN (
       SELECT id FROM sms WHERE status = 'queued' ORDER BY priority, id
       LIMIT max(0, min(?2, ?3 - (SELECT count(*) FROM sms WHERE status = 'sent' AND sent_ms >= ?4)))
     )
     RETURNING id, phone, body`,
  )
    .bind(now, PER_RUN, DAILY_LIMIT, now - (now % 86_400_000))
    .all<{ id: number; phone: string; body: string }>()

  const sent: { id: number; shipment: string | null }[] = []
  for (const [i, row] of results.entries()) {
    // Without an answer it may or may not have left, so it is never tried again: two are worse than none.
    const answer = await sendSms(env, row.phone, row.body).catch((e) => ({ status: -1, message: String(e) }))
    if (answer.status === 0) {
      const shipment = 'shipment_id' in answer && answer.shipment_id
      sent.push({ id: row.id, shipment: shipment ? String(shipment) : null })
      continue
    }
    const error = `${answer.status}: ${answer.message}`
    await remember(env.DB, error)
    if (WAIT.has(answer.status)) {
      await env.DB.prepare("UPDATE sms SET status = 'queued', error = ?2 WHERE id IN (SELECT value FROM json_each(?1))")
        .bind(JSON.stringify(results.slice(i).map((r) => r.id)), error)
        .run()
      break
    }
    await env.DB.prepare("UPDATE sms SET status = 'failed', error = ? WHERE id = ?").bind(error, row.id).run()
  }
  if (sent.length) {
    await env.DB.batch([
      env.DB.prepare(`UPDATE sms SET status = 'sent', sent_ms = ?2, error = NULL,
         shipment_id = (SELECT value ->> 'shipment' FROM json_each(?1) WHERE value ->> 'id' = sms.id)
         WHERE id IN (SELECT value ->> 'id' FROM json_each(?1))`)
        .bind(JSON.stringify(sent), now),
      env.DB.prepare("DELETE FROM settings WHERE key = 'smsError'"),
    ])
  }
  return sent.length
}
