import { calendarName, NEEDS_FOLLOW_UP, type AppointmentWithClient } from '../db/appointments'
import type { Env } from '../env'
import { accessToken, calendarConnected } from './google'

/*
 * Writes appointments into her own Google calendar, which needs it shared with the service account with
 * "make changes to events". Only events the site created are ever touched.
 */

const SCOPE = 'https://www.googleapis.com/auth/calendar.events'
const KEEP = 30 * 86_400_000
/** Each one is up to two requests, and the free plan allows 50 an invocation. */
const PER_RUN = 10

type Row = AppointmentWithClient & { gcal_ms: number | null; needs_follow_up: number }

const eventOf = (id: string, a: Row) => ({
  id,
  status: 'confirmed',
  summary: `${calendarName(a)} · ${a.treatment_name}`,
  description: a.client_phone,
  location: a.address,
  start: { dateTime: new Date(a.start_ms).toISOString() },
  end: { dateTime: new Date(a.end_ms).toISOString() },
  // "Free", so it does not come back as busy time and hold a slot after the appointment moved.
  transparency: 'transparent',
})

function google(env: Env, token: string) {
  const list = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(env.GOOGLE_CALENDAR_ID!)}/events`
  const request = (method: string, path = '', body?: object) =>
    fetch(list + path, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })
  const check = (res: Response) => {
    if (!res.ok) throw new Error(`Google ${res.status}`)
  }
  const eventId = (appointmentId: number) => `avitalak${appointmentId}`

  return {
    async remove(appointmentId: number): Promise<void> {
      const res = await request('DELETE', `/${eventId(appointmentId)}`)
      // Gone already, unless it is the calendar that cannot be found.
      if ((res.status === 404 || res.status === 410) && (await request('GET', '?maxResults=1')).ok) return
      check(res)
    },
    async write(a: Row): Promise<void> {
      const id = eventId(a.id)
      let res = await request('POST', '', eventOf(id, a))
      if (res.status === 409) res = await request('PUT', `/${id}`, eventOf(id, a))
      check(res)
    },
  }
}

/** Sends whatever changed since the last time. What fails stays pending. Never throws. */
export async function pushEvents(env: Env): Promise<void> {
  if (!calendarConnected(env)) return
  const db = env.DB
  try {
    // Removals first: a new appointment may have been given the number of a deleted one.
    const gone = await db.prepare('SELECT appointment_id AS id FROM calendar_removals LIMIT ?').bind(PER_RUN).all<{ id: number }>()
    const { results } = await db
      .prepare(
        `SELECT a.*, c.name AS client_name, c.phone AS client_phone, ${NEEDS_FOLLOW_UP} AS needs_follow_up
         FROM appointments a JOIN clients c ON c.id = a.client_id
         -- The mark can change with no change to the appointment itself, such as when the second one is booked.
         WHERE (a.gcal_ms IS NOT a.updated_at OR a.gcal_follow != ${NEEDS_FOLLOW_UP}) AND a.end_ms > ?1 AND NOT (a.status = 'cancelled' AND a.gcal_ms IS NULL)
         ORDER BY a.updated_at LIMIT ?2`,
      )
      .bind(Date.now() - KEEP, PER_RUN - gone.results.length)
      .all<Row>()
    if (!gone.results.length && !results.length) return

    const calendar = google(env, await accessToken(env, SCOPE))
    const removed: number[] = []
    const sent: { id: number; at: number; follow: number }[] = []
    let failure = ''
    const attempt = async (work: Promise<void>, done: () => void) => {
      try {
        await work
        done()
      } catch (error) {
        console.error('calendar write failed', error)
        failure = String(error instanceof Error ? error.message : error).slice(0, 200)
      }
    }
    for (const { id } of gone.results) await attempt(calendar.remove(id), () => removed.push(id))
    for (const a of results) {
      const work = a.status === 'cancelled' ? calendar.remove(a.id) : calendar.write(a)
      await attempt(work, () => sent.push({ id: a.id, at: a.updated_at, follow: a.needs_follow_up }))
    }
    await db.batch([
      db
        .prepare(
          `UPDATE appointments SET gcal_ms = s.value ->> 'at', gcal_follow = s.value ->> 'follow'
           FROM json_each(?) s WHERE appointments.id = s.value ->> 'id'`,
        )
        .bind(JSON.stringify(sent)),
      // A number that was just written again belongs to the new appointment now.
      db
        .prepare('DELETE FROM calendar_removals WHERE appointment_id IN (SELECT value FROM json_each(?))')
        .bind(JSON.stringify([...removed, ...sent.map((s) => s.id)])),
      failure
        ? db.prepare(`INSERT INTO settings (key, value) VALUES ('calendarWriteError', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1`).bind(failure)
        : db.prepare(`DELETE FROM settings WHERE key = 'calendarWriteError'`),
    ])
  } catch (error) {
    console.error('calendar write failed', error)
  }
}
