export type Client = {
  id: number
  name: string
  phone: string
  email: string | null
  notes: string
  marketing_opt_in: number
  sms_opt_in: number
  consent_ms: number | null
  unsubscribed: number
  /** A regular, marked by her. */
  permanent: number
  created_at: number
}

export const normalizeEmail = (email: string) => email.trim().toLowerCase()

export function getClient(db: D1Database, id: number): Promise<Client | null> {
  return db.prepare('SELECT * FROM clients WHERE id = ?').bind(id).first<Client>()
}

export function getClientByEmail(db: D1Database, email: string): Promise<Client | null> {
  return db.prepare('SELECT * FROM clients WHERE email = ?').bind(normalizeEmail(email)).first<Client>()
}

export async function upsertClientByEmail(
  db: D1Database,
  c: { email: string; name: string; phone: string; optIn?: boolean; smsOptIn?: boolean },
  /** Only when the person saw their current choice, so an empty box means "no". */
  replaceConsent = false,
): Promise<Client> {
  const row = await db
    .prepare(
      `INSERT INTO clients (email, name, phone, marketing_opt_in, created_at, sms_opt_in, consent_ms)
       VALUES (?1, ?2, ?3, ?4, ?5, ?7, CASE WHEN ?4 = 1 OR ?7 = 1 THEN ?5 END)
       ON CONFLICT (email) DO UPDATE SET
         consent_ms = CASE WHEN (?4 = 1 AND marketing_opt_in = 0) OR (?7 = 1 AND sms_opt_in = 0) THEN ?5 ELSE consent_ms END,
         name = ?2, phone = ?3, marketing_opt_in = CASE WHEN ?6 = 1 THEN ?4 ELSE max(marketing_opt_in, ?4) END,
         sms_opt_in = CASE WHEN ?8 = 0 THEN sms_opt_in WHEN ?6 = 1 THEN ?7 ELSE max(sms_opt_in, ?7) END,
         unsubscribed = CASE WHEN ?4 = 1 OR ?7 = 1 THEN 0 ELSE unsubscribed END
       RETURNING *`,
    )
    .bind(normalizeEmail(c.email), c.name.trim(), c.phone.trim(), c.optIn ? 1 : 0, Date.now(), replaceConsent ? 1 : 0, c.smsOptIn ? 1 : 0, c.smsOptIn === undefined ? 0 : 1)
    .first<Client>()
  return row!
}

export async function createClient(db: D1Database, c: { name: string; phone: string; email?: string }): Promise<Client> {
  const row = await db
    .prepare('INSERT INTO clients (name, phone, email, created_at) VALUES (?, ?, ?, ?) RETURNING *')
    .bind(c.name.trim(), c.phone.trim(), c.email ? normalizeEmail(c.email) : null, Date.now())
    .first<Client>()
  return row!
}
