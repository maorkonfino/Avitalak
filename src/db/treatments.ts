export type Category = { key: string; name: string; sort: number }

/** The one with a page of its own, so it cannot be deleted. */
export const COURSES = 'courses'

/** In the order the website shows them; the courses, on a page of their own, come last. */
export async function listCategories(db: D1Database): Promise<Category[]> {
  const { results } = await db.prepare("SELECT * FROM categories ORDER BY key = 'courses', sort, key").all<Category>()
  return results
}

export async function addCategory(db: D1Database, name: string): Promise<void> {
  // The key goes into style sheets, so it is made here and never from the name.
  await db
    .prepare(`INSERT INTO categories (key, name, sort) SELECT 'c' || CAST(?2 AS INTEGER), ?1, coalesce(max(sort), 0) + 1 FROM categories`)
    .bind(name, Date.now())
    .run()
}

export async function renameCategory(db: D1Database, key: string, name: string): Promise<void> {
  await db.prepare('UPDATE categories SET name = ? WHERE key = ?').bind(name, key).run()
}

/** Swaps places with the neighbour. The courses page is not among the tabs, so it takes no part. */
export async function moveCategory(db: D1Database, key: string, to: 'up' | 'down'): Promise<void> {
  const list = (await listCategories(db)).filter((k) => k.key !== COURSES)
  const at = list.findIndex((k) => k.key === key)
  const a = list[at]
  const b = list[at + (to === 'up' ? -1 : 1)]
  if (!a || !b) return
  const set = db.prepare('UPDATE categories SET sort = ? WHERE key = ?')
  await db.batch([set.bind(b.sort, a.key), set.bind(a.sort, b.key)])
}

/** False, and nothing happens, while treatments are still in it. */
export async function deleteCategory(db: D1Database, key: string): Promise<boolean> {
  if (key === COURSES) return false
  const { meta } = await db
    .prepare('DELETE FROM categories WHERE key = ?1 AND NOT EXISTS (SELECT 1 FROM treatments WHERE category = ?1 AND removed = 0)')
    .bind(key)
    .run()
  if (meta.changes) await db.prepare('DELETE FROM photos WHERE slot = ?').bind(key).run()
  return meta.changes > 0
}

export type Treatment = {
  id: number
  name: string
  category: string
  duration_min: number
  price_ils: number
  /** The upper end when the price is a range. */
  price_max_ils?: number | null
  /** The break she needs after it, in minutes. */
  buffer_min?: number
  /** Its own gap between offered times, or null for the general one. */
  slot_step?: number | null
  /** Shown and bookable only for those she marked as regulars. */
  permanent_only?: number
  description: string
  sort: number
  active: number
  /** Comma-separated weekdays (0 = Sunday), or null for any open day. */
  days: string | null
  address_id: number
  /** The second session to remind her to book after this one, or null. */
  follow_up_id?: number | null
}

export async function listTreatments(db: D1Database, opts: { includeHidden?: boolean } = {}): Promise<Treatment[]> {
  const where = opts.includeHidden ? 'WHERE removed = 0' : 'WHERE removed = 0 AND active = 1'
  const { results } = await db.prepare(`SELECT * FROM treatments ${where} ORDER BY sort, id`).all<Treatment>()
  return results
}

export function getTreatment(db: D1Database, id: number): Promise<Treatment | null> {
  return db.prepare('SELECT * FROM treatments WHERE id = ?').bind(id).first<Treatment>()
}

export async function saveTreatment(db: D1Database, t: Omit<Treatment, 'id'> & { id?: number }): Promise<void> {
  const values = [t.name, t.category, t.duration_min, t.price_ils, t.description, t.sort, t.active, t.days, t.address_id, t.follow_up_id ?? null, t.price_max_ils ?? null, t.buffer_min ?? 30, t.slot_step ?? null, t.permanent_only ?? 0]
  const sql = t.id
    ? `UPDATE treatments SET name=?, category=?, duration_min=?, price_ils=?, description=?, sort=?, active=?, days=?, address_id=?, follow_up_id=?, price_max_ils=?, buffer_min=?, slot_step=?, permanent_only=? WHERE id=?`
    : `INSERT INTO treatments (name, category, duration_min, price_ils, description, sort, active, days, address_id, follow_up_id, price_max_ils, buffer_min, slot_step, permanent_only) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)`
  await db.prepare(sql).bind(...values, ...(t.id ? [t.id] : [])).run()
}

/** Gone from every list and from the site; appointments that name it stay as they are. */
export async function removeTreatment(db: D1Database, id: number): Promise<void> {
  await db.batch([
    db.prepare('UPDATE treatments SET removed = 1, active = 0 WHERE id = ?').bind(id),
    db.prepare('DELETE FROM waitlist WHERE treatment_id = ?').bind(id),
  ])
}

/** How many appointments are still ahead, by treatment; one query for the whole list. */
export async function comingByTreatment(db: D1Database, now: number): Promise<Map<number, number>> {
  const { results } = await db
    .prepare(`SELECT treatment_id AS id, count(*) AS n FROM appointments WHERE status = 'booked' AND start_ms > ? GROUP BY treatment_id`)
    .bind(now)
    .all<{ id: number; n: number }>()
  return new Map(results.map((r) => [r.id, r.n]))
}
