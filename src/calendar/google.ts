import { getSettings } from '../db/schedule'
import type { Env } from '../env'
import { addDays, toLocal, toUtc } from '../lib/time'

/*
 * Reads when she is busy from her Google calendar, through a service account the calendar is shared with.
 * Only free and busy times are asked for; what an event is never gets read. Writing is in events.ts.
 */

type Busy = { start_ms: number; end_ms: number }

const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const FREEBUSY_URL = 'https://www.googleapis.com/calendar/v3/freeBusy'
const SCOPE = 'https://www.googleapis.com/auth/calendar.freebusy'
const DAY = 86_400_000
/** Google refuses very long ranges. */
const CHUNK = 60 * DAY

export const calendarConnected = (env: Env) => !!(env.GOOGLE_SERVICE_ACCOUNT && env.GOOGLE_CALENDAR_ID)

const base64url = (data: string | ArrayBuffer) => {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : new Uint8Array(data)
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

async function call<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, { ...init, method: 'POST', signal: AbortSignal.timeout(5000) })
  if (!res.ok) throw new Error(`Google ${res.status}`)
  return res.json<T>()
}

export async function accessToken(env: Env, scope = SCOPE): Promise<string> {
  const account = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT!) as { client_email: string; private_key: string }
  const der = Uint8Array.from(atob(account.private_key.replace(/-----[^-]+-----|\s/g, '')), (c) => c.charCodeAt(0))
  const key = await crypto.subtle.importKey('pkcs8', der, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
  const now = Math.floor(Date.now() / 1000)
  const claims = { iss: account.client_email, scope, aud: TOKEN_URL, iat: now, exp: now + 3600 }
  const unsigned = `${base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${base64url(JSON.stringify(claims))}`
  const signature = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(unsigned))
  const { access_token } = await call<{ access_token: string }>(TOKEN_URL, {
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: `${unsigned}.${base64url(signature)}`,
    }),
  })
  return access_token
}

/** Throws rather than report a time as free when it could not be read. */
async function fetchBusy(env: Env, fromMs: number, toMs: number): Promise<Busy[]> {
  const token = await accessToken(env)
  const id = env.GOOGLE_CALENDAR_ID!
  const busy: Busy[] = []
  for (let from = fromMs; from < toMs; from += CHUNK) {
    const { calendars } = await call<{
      calendars: Record<string, { busy?: { start: string; end: string }[]; errors?: { reason: string }[] }>
    }>(FREEBUSY_URL, {
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        timeMin: new Date(from).toISOString(),
        timeMax: new Date(Math.min(from + CHUNK, toMs)).toISOString(),
        items: [{ id }],
      }),
    })
    const calendar = calendars[id]
    if (!calendar?.busy || calendar.errors) throw new Error(`Google calendar: ${calendar?.errors?.[0]?.reason ?? 'no answer'}`)
    busy.push(...calendar.busy.map((b) => ({ start_ms: Date.parse(b.start), end_ms: Date.parse(b.end) })))
  }
  return busy.sort((a, b) => a.start_ms - b.start_ms || a.end_ms - b.end_ms)
}

const setting = (db: D1Database, key: string, value: string) =>
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value').bind(key, value)

/** Copies her busy times for the whole booking window. On any failure the previous copy stays. Never throws. */
export async function syncBusy(env: Env, now: number): Promise<void> {
  if (!calendarConnected(env)) return
  const db = env.DB
  try {
    const { horizonDays } = await getSettings(db)
    const today = toLocal(now).date
    const busy = await fetchBusy(env, toUtc(today, 0), toUtc(addDays(today, horizonDays + 2), 0))
    const fresh = JSON.stringify(busy)
    const { results } = await db.prepare('SELECT start_ms, end_ms FROM calendar_busy ORDER BY start_ms, end_ms').all<Busy>()
    const writes = [setting(db, 'calendarOk', String(now)), db.prepare(`DELETE FROM settings WHERE key = 'calendarError'`)]
    // Rewriting rows that did not change every few minutes would use up the free plan's daily writes.
    if (JSON.stringify(results) !== fresh) {
      writes.push(
        db.prepare('DELETE FROM calendar_busy'),
        db.prepare(`INSERT INTO calendar_busy (start_ms, end_ms) SELECT value ->> 'start_ms', value ->> 'end_ms' FROM json_each(?)`).bind(fresh),
      )
    }
    await db.batch(writes)
  } catch (error) {
    console.error('calendar sync failed', error)
    await setting(db, 'calendarError', String(error instanceof Error ? error.message : error).slice(0, 200)).run()
  }
}

/**
 * Asks Google right before a booking, for events added since the last sync.
 * If Google cannot be reached the answer is no: the last copy has already been checked.
 */
export async function takenInCalendar(env: Env, startMs: number, endMs: number, gapMin: number): Promise<boolean> {
  if (!calendarConnected(env)) return false
  const gap = gapMin * 60_000
  try {
    if (!(await fetchBusy(env, startMs - gap, endMs + gap)).length) return false
  } catch (error) {
    console.error('calendar check failed', error)
    return false
  }
  await syncBusy(env, Date.now())
  return true
}

/** When the last good read was, and what went wrong since, if anything. */
export async function calendarStatus(db: D1Database): Promise<{ ok?: number; error?: string; writeError?: string }> {
  const { results } = await db
    .prepare(`SELECT key, value FROM settings WHERE key IN ('calendarOk', 'calendarError', 'calendarWriteError')`)
    .all<{ key: string; value: string }>()
  const map = new Map(results.map((r) => [r.key, r.value]))
  return { ok: Number(map.get('calendarOk')) || undefined, error: map.get('calendarError'), writeError: map.get('calendarWriteError') }
}
