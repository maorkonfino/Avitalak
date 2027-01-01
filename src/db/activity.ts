import { toLocal, toUtc } from '../lib/time'

export const ACTIONS = { signup: 'הרשמה', visit: 'כניסה לאתר', booked: 'קביעת תור', cancelled: 'ביטול תור', approved: 'אישור הגעה' }
export type Action = keyof typeof ACTIONS

/** How long the record is kept, and how far back her page shows. */
export const ACTIVITY_MS = 61 * 86_400_000

export async function recordSignUp(db: D1Database, clientId: number): Promise<void> {
  await db.prepare("INSERT INTO activity (client_id, kind, at_ms) VALUES (?, 'signup', ?)").bind(clientId, Date.now()).run()
}

/** Something the customer did to an appointment. */
export async function recordAppointment(db: D1Database, kind: 'booked' | 'cancelled' | 'approved', appointmentId: number): Promise<void> {
  await db
    .prepare(
      `INSERT INTO activity (client_id, kind, at_ms, treatment_name, start_ms)
       SELECT client_id, ?1, ?2, treatment_name, start_ms FROM appointments WHERE id = ?3`,
    )
    .bind(kind, Date.now(), appointmentId)
    .run()
}

/** A signed-in customer opening the site, once a day. */
export async function recordVisit(db: D1Database, email: string): Promise<void> {
  const now = Date.now()
  await db
    .prepare(
      `INSERT INTO activity (client_id, kind, at_ms)
       SELECT id, 'visit', ?2 FROM clients c WHERE c.email = ?1
         AND NOT EXISTS (SELECT 1 FROM activity WHERE client_id = c.id AND kind = 'visit' AND at_ms >= ?3)`,
    )
    .bind(email, now, toUtc(toLocal(now).date, 0))
    .run()
}
