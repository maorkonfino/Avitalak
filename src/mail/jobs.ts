import type { Context } from 'hono'
import { adminEmails } from '../auth/session'
import { getAppointment } from '../db/appointments'
import { openSlots } from '../db/open'
import { getTreatment } from '../db/treatments'
import type { App, Env } from '../env'
import { price } from '../lib/text'
import { formatHe, toLocal } from '../lib/time'
import { enqueue, flush, type Mail } from './outbox'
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
    price: price(a.price_ils),
    link: `${env.SITE_URL}/account`,
    event: EVENTS[kind],
  }
  const mails: Mail[] = []
  if (a.client_email) mails.push({ to: a.client_email, priority: 1, ...(await render(env.DB, kind, vars)) })
  if (byClient) {
    const notice = await render(env.DB, 'admin_notice', { ...vars, link: `${env.SITE_URL}/admin?date=${toLocal(a.start_ms).date}` })
    for (const to of adminEmails(env)) mails.push({ to, priority: 1, ...notice })
  }
  await enqueue(env.DB, mails)
}

/** Tells everyone waiting for that date, if their treatment now fits somewhere in it. */
export async function onFreed(env: Env, startMs: number): Promise<void> {
  const now = Date.now()
  if (startMs <= now) return
  const { date } = toLocal(startMs)
  const { results } = await env.DB.prepare(
    `SELECT w.id, w.treatment_id, c.name, c.email FROM waitlist w JOIN clients c ON c.id = w.client_id
     WHERE w.date = ? AND c.email IS NOT NULL ORDER BY w.id LIMIT 80`,
  )
    .bind(date)
    .all<{ id: number; treatment_id: number; name: string; email: string }>()
  if (!results.length) return

  const template = await getTemplate(env.DB, 'freed')
  const mails: Mail[] = []
  for (const treatmentId of new Set(results.map((r) => r.treatment_id))) {
    const treatment = await getTreatment(env.DB, treatmentId)
    if (!treatment?.active || !(await openSlots(env.DB, treatment, date, date, now)).has(date)) continue
    for (const w of results.filter((r) => r.treatment_id === treatmentId)) {
      const vars = {
        name: w.name,
        treatment: treatment.name,
        when: formatHe(startMs),
        link: `${env.SITE_URL}/book/${treatmentId}?date=${date}`,
      }
      mails.push({ to: w.email, priority: 1, dedupeKey: `freed:${w.id}:${startMs}`, subject: fill(template.subject, vars), body: fill(template.body, vars) })
    }
  }
  await enqueue(env.DB, mails)
}

/** Sends what is queued after the response, without making the visitor wait. */
export function sendSoon(c: Context<App>): void {
  try {
    c.executionCtx.waitUntil(flush(c.env, Date.now()))
  } catch {
    // No execution context (tests): the cron picks the queue up.
  }
}
