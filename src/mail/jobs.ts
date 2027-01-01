import type { Context } from 'hono'
import { adminEmails, isAdminEmail } from '../auth/session'
import { ACTIVITY_MS, recordSignUp } from '../db/activity'
import { between, followUps, getAppointment } from '../db/appointments'
import { openSlotsFor, slotKey } from '../db/open'
import type { Treatment } from '../db/treatments'
import type { App, Env } from '../env'
import { CONTACT, priceOf } from '../lib/text'
import { addDays, formatHe, toClock, toLocal, toUtc } from '../lib/time'
import { inPart, type Part } from '../lib/waitlist'
import { confirmToken } from './confirm'
import { approvalLine } from './html'
import { enqueue, flush, type Mail } from './outbox'
import { flushSms, localMobile, queueSms, smsConfigured, type Sms } from './sms'
import { fill, getTemplate, render } from './templates'

const EVENTS = { booked: 'תור חדש', moved: 'תור שונה', cancelled: 'תור בוטל' }

export async function notify(env: Env, kind: keyof typeof EVENTS, apptId: number, byClient: boolean): Promise<void> {
  const a = await getAppointment(env.DB, apptId)
  if (!a) return
  const vars = {
    name: a.client_name,
    phone: a.client_phone,
    treatment: a.treatment_name,
    when: formatHe(a.start_ms),
    price: priceOf(a),
    address: a.address,
    link: `${env.SITE_URL}/account`,
    event: EVENTS[kind],
  }
  const mails: Mail[] = []
  const message = await render(env.DB, kind, vars)
  if (a.client_email) mails.push({ to: a.client_email, priority: 1, ...message })
  await queueSms(env, [{ phone: a.client_phone, body: message.body }])
  if (byClient) {
    const notice = await render(env.DB, 'admin_notice', { ...vars, link: `${env.SITE_URL}/admin?date=${toLocal(a.start_ms).date}` })
    // A manager who books for herself already has the confirmation.
    for (const to of adminEmails(env)) {
      if (to.toLowerCase() !== a.client_email?.toLowerCase()) mails.push({ to, priority: 1, ...notice })
    }
  }
  await enqueue(env.DB, mails)
}

/**
 * Tells those waiting for that date for whom the freed time itself opened a booking: their treatment now
 * fits over it, at the part of the day they asked for. The email names that start time.
 * The number of queries does not grow with the waiting list (the free plan allows 50 a request).
 */
export async function onFreed(env: Env, freed: { start_ms: number; end_ms: number; buffer_min?: number }): Promise<void> {
  const { start_ms: startMs } = freed
  // Its break is freed along with it.
  const endMs = freed.end_ms + (freed.buffer_min ?? 0) * 60_000
  const now = Date.now()
  if (startMs <= now) return
  const { date } = toLocal(startMs)
  const { results } = await env.DB.prepare(
    `SELECT w.client_id, w.part, w.first_visit, c.name AS client_name, c.email, c.phone, t.*,
       t.duration_min + w.first_visit * coalesce((SELECT first_visit_min FROM categories WHERE key = t.category), 0) AS duration_min,
       (SELECT text FROM addresses WHERE id = t.address_id) AS address FROM waitlist w
     JOIN clients c ON c.id = w.client_id JOIN treatments t ON t.id = w.treatment_id
     WHERE w.date <= ?1 AND coalesce(w.date_to, w.date) >= ?1 AND c.email IS NOT NULL AND t.active = 1
       AND (c.permanent = 1 OR t.permanent_only = 0) ORDER BY w.id LIMIT 80`,
  )
    .bind(date)
    .all<Treatment & { address: string; client_id: number; part: Part; first_visit: number; client_name: string; email: string; phone: string }>()
  if (!results.length) return

  const fits = await openSlotsFor(env.DB, results, date, now)
  const template = await getTemplate(env.DB, 'freed')
  const mails = new Map<number, Mail>()
  const texts: Sms[] = []
  for (const w of results) {
    // A start that runs into the freed time was blocked until now.
    const opened = (fits.get(slotKey(w)) ?? []).filter(
      (s) => s < endMs && s + (w.duration_min + (w.buffer_min ?? 0)) * 60_000 > startMs && inPart(s, w.part),
    )
    if (!opened.length || mails.has(w.client_id)) continue
    const when = formatHe(opened.includes(startMs) ? startMs : opened[0]!)
    const vars = { name: w.client_name, treatment: w.name, address: w.address, when, link: `${env.SITE_URL}/book/${w.id}?date=${date}${w.first_visit ? '&first=1' : ''}` }
    const dedupeKey = `freed:${w.client_id}:${startMs}`
    const body = fill(template.body, vars)
    mails.set(w.client_id, { to: w.email, priority: 1, dedupeKey, subject: fill(template.subject, vars), body })
    texts.push({ phone: w.phone, body, dedupeKey })
  }
  await enqueue(env.DB, [...mails.values()])
  await queueSms(env, texts)
}

/**
 * Tells her once about each customer who signs up, those imported earlier included. It waits for a
 * name and phone, which a new one gives after the code.
 */
export async function announceSignUp(env: Env, email: string): Promise<void> {
  if (isAdminEmail(env, email)) return
  // One statement marks and reads, so two requests cannot both announce.
  const client = await env.DB.prepare(
    `UPDATE clients SET signed_up_ms = ?2 WHERE email = ?1 AND signed_up_ms IS NULL AND name != '' AND phone != ''
     RETURNING id, name, phone, email`,
  )
    .bind(email.trim().toLowerCase(), Date.now())
    .first<{ id: number; name: string; phone: string; email: string }>()
  if (!client) return
  await recordSignUp(env.DB, client.id)
  await enqueue(env.DB, [{
    to: CONTACT.email,
    priority: 1,
    dedupeKey: `signup:${client.id}`,
    subject: `הרשמה לאתר: ${client.name}`,
    body: `${client.name}\n${client.phone}\n${client.email}\n\nלכרטיס הלקוחה: ${env.SITE_URL}/admin/clients/${client.id}`,
  }])
}

const CHANGES_PER_DAY = 10

/** Stops one address from using up the day's email by booking and cancelling over and over. */
export async function tooManyChanges(db: D1Database, email: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT count(*) AS n FROM outbox WHERE to_email = ? AND priority = 1 AND created_ms > ?')
    .bind(email, Date.now() - 86_400_000)
    .first<{ n: number }>()
  return row!.n >= CHANGES_PER_DAY
}

/** Sends what is queued after the response, without making the visitor wait. */
export function sendSoon(c: Context<App>): void {
  try {
    c.executionCtx.waitUntil(flush(c.env, Date.now()).then(() => flushSms(c.env, Date.now())))
  } catch {
    // No execution context (tests): the cron picks the queue up.
  }
}

const REMINDER_FROM = 10 * 60 // local time

/** Safe to run repeatedly: the dedupe key holds one reminder per appointment time. */
export async function queueReminders(env: Env, now: number): Promise<void> {
  const local = toLocal(now)
  if (local.minutes < REMINDER_FROM) return
  const tomorrow = addDays(local.date, 1)
  const from = toUtc(tomorrow, 0)
  const to = toUtc(addDays(tomorrow, 1), 0)
  // Booked or moved today: that email just arrived, a reminder on top of it says nothing new.
  const midnight = toUtc(local.date, 0)
  const due = (await between(env.DB, from, to)).filter(
    (a) =>
      a.status === 'booked' && a.start_ms >= from && a.updated_at < midnight &&
      (a.client_email || (smsConfigured(env) && localMobile(a.client_phone))),
  )
  if (!due.length) return
  const template = await getTemplate(env.DB, 'reminder')
  const tokens = await Promise.all(due.map((a) => confirmToken(env, a)))
  const messages = due.map((a, i) => {
    const vars = {
      name: a.client_name,
      treatment: a.treatment_name,
      when: formatHe(a.start_ms),
      price: priceOf(a),
      address: a.address,
      link: `${env.SITE_URL}/account`,
    }
    return {
      appointment: a,
      priority: 1 as const,
      dedupeKey: `reminder:${a.id}:${a.start_ms}`,
      subject: fill(template.subject, vars),
      // Added here rather than in the template, so wording she changed still gets the button.
      body: `${fill(template.body, vars)}\n\n${approvalLine(`${env.SITE_URL}/confirm/${tokens[i]}`)}`,
    }
  })
  await enqueue(
    env.DB,
    messages.flatMap(({ appointment, ...m }) => (appointment.client_email ? [{ ...m, to: appointment.client_email }] : [])),
  )
  await queueSms(env, messages.map((m) => ({ phone: m.appointment.client_phone, body: m.body, dedupeKey: m.dedupeKey })))
}

const UNAPPROVED_FROM = 22 * 60

/** In the evening, tells her which of tomorrow's arrivals nobody approved, so she can call. */
export async function queueUnapproved(env: Env, now: number): Promise<void> {
  const local = toLocal(now)
  if (local.minutes < UNAPPROVED_FROM) return
  const tomorrow = addDays(local.date, 1)
  const from = toUtc(tomorrow, 0)
  const due = (await between(env.DB, from, toUtc(addDays(tomorrow, 1), 0)))
    .filter((a) => a.status === 'booked' && a.start_ms >= from && a.confirmed_start !== a.start_ms)
  if (!due.length) return
  // The same test as the reminder's: it carries the approval link, so without it there was nothing to press.
  const asked = (a: (typeof due)[number]) =>
    a.updated_at < toUtc(local.date, 0) && !!(a.client_email || (smsConfigured(env) && localMobile(a.client_phone)))
  const lines = due.map((a) =>
    [toClock(toLocal(a.start_ms).minutes), a.client_name, a.treatment_name, a.client_phone, a.address].filter(Boolean).join(' · ') +
    (asked(a) ? '' : ' (לא נשלחה בקשת אישור)'),
  )
  const [, month, day] = tomorrow.split('-').map(Number)
  await enqueue(env.DB, [{
    to: CONTACT.email,
    priority: 1,
    dedupeKey: `unapproved:${tomorrow}`,
    subject: `תורים מחר (${day}.${month}) בלי אישור הגעה: ${due.length}`,
    body: `${lines.join('\n\n')}\n\nליומן: ${env.SITE_URL}/admin`,
  }])
}

/**
 * The same evening, tells her whose second session is still to be booked. It repeats each day
 * until she books it or says on the calendar that it is not needed.
 */
export async function queueFollowUps(env: Env, now: number): Promise<void> {
  const local = toLocal(now)
  if (local.minutes < UNAPPROVED_FROM) return
  const due = (await followUps(env.DB, now)).filter((w) => w.start_ms <= now)
  if (!due.length) return
  const lines = due.map((w) => {
    const first = toLocal(w.start_ms).date.split('-').reverse().join('.')
    return `${w.client_name} · ${w.client_phone} · ${w.treatment_name} (טיפול ראשון ב-${first})`
  })
  await enqueue(env.DB, [{
    to: CONTACT.email,
    priority: 1,
    dedupeKey: `followup:${local.date}`,
    subject: `לקבוע המשך טיפול: ${due.length}`,
    body: `${lines.join('\n\n')}\n\nלקביעה, או לסימון שלא צריך: ${env.SITE_URL}/admin`,
  }])
}

export async function cleanUp(env: Env, now: number): Promise<void> {
  const day = 86_400_000
  await env.DB.batch([
    // Codes are kept a day because the sending limits count them.
    env.DB.prepare('DELETE FROM codes WHERE created_ms < ?').bind(now - day),
    env.DB.prepare('DELETE FROM sessions WHERE expires_ms < ?').bind(now),
    env.DB.prepare(`DELETE FROM outbox WHERE status != 'queued' AND created_ms < ?`).bind(now - 30 * day),
    env.DB.prepare(`DELETE FROM sms WHERE status != 'queued' AND created_ms < ?`).bind(now - 30 * day),
    env.DB.prepare('DELETE FROM activity WHERE at_ms < ?').bind(now - ACTIVITY_MS),
  ])
}
