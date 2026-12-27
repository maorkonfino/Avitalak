import type { AppointmentWithClient } from '../db/appointments'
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

type Row = AppointmentWithClient & { gcal_ms: number | null }

const eventOf = (id: string, a: Row) => ({
  id,
  status: 'confirmed',
  summary: `${a.client_name} · ${a.treatment_name}`,
  description: a.client_phone,
  start: { dateTime: new Date(a.start_ms).toISOString() },
  end: { dateTime: new Date(a.end_ms).toISOString() },
  // "Free", so it does not come back as busy time and hold a slot after the appointment moved.
  transparency: 'transparent',
})

async function send(env: Env, token: string, a: Row): Promise<void> {
  const list = `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(env.GOOGLE_CALENDAR_ID!)}/events`
  const id = `avitalak${a.id}`
  const request = (method: string, url: string, body?: object) =>
    fetch(url, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    })

  let res: Response
  if (a.status === 'cancelled') {
    res = await request('DELETE', `${list}/${id}`)
    if (res.status === 404 || res.status === 410) {
      // Gone already, unless it is the calendar that cannot be found.
      if ((await request('GET', list + '?maxResults=1')).ok) return
    }
  } else {
    res = await request('POST', list, eventOf(id, a))
    if (res.status === 409) res = await request('PUT', `${list}/${id}`, eventOf(id, a))
  }
  if (!res.ok) throw new Error(`Google ${res.status}`)
}

/** Sends whatever changed since the last time. What fails stays pending. Never throws. */
export async function pushEvents(env: Env): Promise<void> {
  if (!calendarConnected(env)) return
  const db = env.DB
  try {
    const { results } = await db
      .prepare(
        `SELECT a.*, c.name AS client_name, c.phone AS client_phone FROM appointments a JOIN clients c ON c.id = a.client_id
         WHERE a.gcal_ms IS NOT a.updated_at AND a.end_ms > ?1 AND NOT (a.status = 'cancelled' AND a.gcal_ms IS NULL)
         ORDER BY a.updated_at LIMIT ?2`,
      )
      .bind(Date.now() - KEEP, PER_RUN)
      .all<Row>()
    if (!results.length) return

    const token = await accessToken(env, SCOPE)
    const sent: { id: number; at: number }[] = []
    let failure = ''
    for (const a of results) {
      try {
        await send(env, token, a)
        sent.push({ id: a.id, at: a.updated_at })
      } catch (error) {
        console.error('calendar write failed', error)
        failure = String(error instanceof Error ? error.message : error).slice(0, 200)
      }
    }
    await db.batch([
      db
        .prepare(
          `UPDATE appointments SET gcal_ms = s.value ->> 'at' FROM json_each(?) s WHERE appointments.id = s.value ->> 'id'`,
        )
        .bind(JSON.stringify(sent)),
      failure
        ? db.prepare(`INSERT INTO settings (key, value) VALUES ('calendarWriteError', ?1) ON CONFLICT (key) DO UPDATE SET value = ?1`).bind(failure)
        : db.prepare(`DELETE FROM settings WHERE key = 'calendarWriteError'`),
    ])
  } catch (error) {
    console.error('calendar write failed', error)
  }
}
