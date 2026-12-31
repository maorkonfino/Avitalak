import type { Treatment } from './treatments'

export type Status = 'booked' | 'cancelled' | 'done' | 'no_show'

export type Appointment = {
  id: number
  client_id: number
  treatment_id: number
  treatment_name: string
  price_ils: number
  start_ms: number
  end_ms: number
  status: Status
  created_at: number
  updated_at: number
  note: string
  /** Where it was booked to take place. */
  address: string
  /** The start time the client approved arriving at. */
  confirmed_start: number | null
}

export type AppointmentWithClient = Appointment & { client_name: string; client_phone: string; client_email: string | null }

/** 1 for a first session (appointments alias `a`) whose second she has yet to book, else 0. */
export const NEEDS_FOLLOW_UP = `(a.status IN ('booked', 'done') AND a.no_follow_up = 0 AND EXISTS (
  SELECT 1 FROM treatments t JOIN treatments next ON next.id = t.follow_up_id AND next.removed = 0
  WHERE t.id = a.treatment_id AND NOT EXISTS (
    SELECT 1 FROM appointments o WHERE o.client_id = a.client_id AND o.treatment_id = next.id
      AND o.status != 'cancelled' AND o.start_ms > a.start_ms)))`

/** What her calendars call an appointment. */
export const calendarName = (a: { client_name: string; needs_follow_up?: number }) =>
  a.needs_follow_up ? `${a.client_name} · לקבוע המשך` : a.client_name

const MINUTE = 60_000
const SELECT = `SELECT a.*, c.name AS client_name, c.phone AS client_phone, c.email AS client_email
  FROM appointments a JOIN clients c ON c.id = a.client_id`

/**
 * One statement, so two requests cannot both take a slot: D1 runs writes one at a time.
 * Returns the new id, or null if the time is taken.
 */
export async function book(
  db: D1Database,
  input: { clientId: number; treatment: Treatment; startMs: number; gapMin: number; maxUpcoming?: number },
): Promise<number | null> {
  const { clientId, treatment: t, startMs, gapMin, maxUpcoming = 0 } = input
  const end = startMs + t.duration_min * MINUTE
  const gap = gapMin * MINUTE
  const row = await db
    .prepare(
      `INSERT INTO appointments (client_id, treatment_id, treatment_name, price_ils, start_ms, end_ms, created_at, updated_at, address)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7,
         coalesce((SELECT a.text FROM treatments t JOIN addresses a ON a.id = t.address_id WHERE t.id = ?2), '')
       WHERE NOT EXISTS (SELECT 1 FROM appointments WHERE status = 'booked' AND start_ms < ?6 + ?8 AND end_ms + ?8 > ?5)
         AND (?9 = 0 OR (SELECT count(*) FROM appointments WHERE client_id = ?1 AND status = 'booked' AND start_ms > ?7) < ?9)
       RETURNING id`,
    )
    .bind(clientId, t.id, t.name, t.price_ils, startMs, end, Date.now(), gap, maxUpcoming)
    .first<{ id: number }>()
  return row?.id ?? null
}

export async function move(db: D1Database, id: number, startMs: number, gapMin: number): Promise<boolean> {
  const gap = gapMin * MINUTE
  const { meta } = await db
    .prepare(
      `UPDATE appointments SET start_ms = ?2, end_ms = ?2 + (end_ms - start_ms), updated_at = ?3,
         address = coalesce((SELECT a.text FROM treatments t JOIN addresses a ON a.id = t.address_id WHERE t.id = appointments.treatment_id), address)
       WHERE id = ?1 AND status = 'booked' AND NOT EXISTS (
         SELECT 1 FROM appointments o WHERE o.id != ?1 AND o.status = 'booked'
           AND o.start_ms < ?2 + (appointments.end_ms - appointments.start_ms) + ?4 AND o.end_ms + ?4 > ?2)`,
    )
    .bind(id, startMs, Date.now(), gap)
    .run()
  return meta.changes > 0
}

export async function setStatus(db: D1Database, id: number, status: Status): Promise<void> {
  await db.prepare('UPDATE appointments SET status = ?, updated_at = ? WHERE id = ?').bind(status, Date.now(), id).run()
}

/** Undoes "done" or "no-show", unless someone else has the time by now. */
export async function reopen(db: D1Database, id: number): Promise<boolean> {
  const { meta } = await db
    .prepare(
      `UPDATE appointments SET status = 'booked', updated_at = ?2
       WHERE id = ?1 AND status IN ('done', 'no_show') AND NOT EXISTS (
         SELECT 1 FROM appointments o WHERE o.id != ?1 AND o.status = 'booked'
           AND o.start_ms < appointments.end_ms AND o.end_ms > appointments.start_ms)`,
    )
    .bind(id, Date.now())
    .run()
  return meta.changes > 0
}

export function getAppointment(db: D1Database, id: number): Promise<AppointmentWithClient | null> {
  return db.prepare(`${SELECT} WHERE a.id = ?`).bind(id).first<AppointmentWithClient>()
}

/** Appointments overlapping the window, cancelled ones included. */
export async function between(db: D1Database, fromMs: number, toMs: number): Promise<(AppointmentWithClient & { needs_follow_up: number })[]> {
  const { results } = await db
    .prepare(
      `SELECT a.*, c.name AS client_name, c.phone AS client_phone, c.email AS client_email, ${NEEDS_FOLLOW_UP} AS needs_follow_up
       FROM appointments a JOIN clients c ON c.id = a.client_id
       WHERE a.start_ms < ?2 AND a.end_ms > ?1 ORDER BY a.start_ms`,
    )
    .bind(fromMs, toMs)
    .all<AppointmentWithClient & { needs_follow_up: number }>()
  return results
}

/** Times that are taken in the window: by appointments and, unless `own` is off, by her Google calendar. */
export async function busyBetween(db: D1Database, fromMs: number, toMs: number, exceptId = 0, own = true) {
  const { results } = await db
    .prepare(
      `SELECT start_ms, end_ms FROM appointments WHERE status = 'booked' AND start_ms < ?2 AND end_ms > ?1 AND id != ?3
       UNION ALL SELECT start_ms, end_ms FROM calendar_busy WHERE ?4 AND start_ms < ?2 AND end_ms > ?1`,
    )
    .bind(fromMs, toMs, exceptId, own ? 1 : 0)
    .all<{ start_ms: number; end_ms: number }>()
  return results
}

export async function forClient(db: D1Database, clientId: number): Promise<Appointment[]> {
  const { results } = await db
    .prepare('SELECT * FROM appointments WHERE client_id = ? ORDER BY start_ms DESC')
    .bind(clientId)
    .all<Appointment>()
  return results
}

/** A treatment that happened: marked done, or its time passed with nothing said against it. */
export const isVisit = (a: Appointment, now: number) => a.status === 'done' || (a.status === 'booked' && a.end_ms <= now)

export function canClientChange(startMs: number, now: number): boolean {
  return startMs - now > 24 * 60 * MINUTE
}

export type FollowUp = { id: number; start_ms: number; client_name: string; client_phone: string; client_email: string | null; treatment_id: number; treatment_name: string }

/**
 * First sessions, from their day on, whose second is not booked yet. `only` narrows it to one of them.
 */
export async function followUps(db: D1Database, now: number, only?: number): Promise<FollowUp[]> {
  const { results } = await db
    .prepare(
      `SELECT a.id, a.start_ms, c.name AS client_name, c.phone AS client_phone, c.email AS client_email,
         next.id AS treatment_id, next.name AS treatment_name
       FROM appointments a
       JOIN treatments t ON t.id = a.treatment_id
       JOIN treatments next ON next.id = t.follow_up_id AND next.removed = 0
       JOIN clients c ON c.id = a.client_id
       WHERE ${NEEDS_FOLLOW_UP} AND a.start_ms < ?1 AND (?2 IS NULL OR a.id = ?2)
       ORDER BY a.start_ms LIMIT 20`,
    )
    // Later today counts: she can book the second while the client is still with her.
    .bind(now + 12 * 3_600_000, only ?? null)
    .all<FollowUp>()
  return results
}
