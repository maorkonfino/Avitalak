export type Category = { key: string; name: string; sort: number }

/** The one with a page of its own, so it cannot be deleted. */
export const COURSES = 'courses'

export async function listCategories(db: D1Database): Promise<Category[]> {
  const { results } = await db.prepare('SELECT * FROM categories ORDER BY sort, key').all<Category>()
  return results
}

export async function addCategory(db: D1Database, name: string): Promise<void> {
  // The key goes into style sheets, so it is made here and never from the name.
  await db
    .prepare(`INSERT INTO categories (key, name, sort) SELECT 'c' || ?2, ?1, coalesce(max(sort), 0) + 1 FROM categories`)
    .bind(name, Date.now())
    .run()
}

export async function renameCategory(db: D1Database, key: string, name: string): Promise<void> {
  await db.prepare('UPDATE categories SET name = ? WHERE key = ?').bind(name, key).run()
}

/** False, and nothing happens, while treatments are still in it. */
export async function deleteCategory(db: D1Database, key: string): Promise<boolean> {
  if (key === COURSES) return false
  const { meta } = await db
    .prepare('DELETE FROM categories WHERE key = ?1 AND NOT EXISTS (SELECT 1 FROM treatments WHERE category = ?1)')
    .bind(key)
    .run()
  return meta.changes > 0
}

export type Treatment = {
  id: number
  name: string
  category: string
  duration_min: number
  price_ils: number
  description: string
  sort: number
  active: number
  /** Comma-separated weekdays (0 = Sunday), or null for any open day. */
  days: string | null
}

export async function listTreatments(db: D1Database, opts: { includeHidden?: boolean } = {}): Promise<Treatment[]> {
  const where = opts.includeHidden ? '' : 'WHERE active = 1'
  const { results } = await db.prepare(`SELECT * FROM treatments ${where} ORDER BY sort, id`).all<Treatment>()
  return results
}

export function getTreatment(db: D1Database, id: number): Promise<Treatment | null> {
  return db.prepare('SELECT * FROM treatments WHERE id = ?').bind(id).first<Treatment>()
}

export async function saveTreatment(db: D1Database, t: Omit<Treatment, 'id'> & { id?: number }): Promise<void> {
  const values = [t.name, t.category, t.duration_min, t.price_ils, t.description, t.sort, t.active, t.days]
  const sql = t.id
    ? `UPDATE treatments SET name=?, category=?, duration_min=?, price_ils=?, description=?, sort=?, active=?, days=? WHERE id=?`
    : `INSERT INTO treatments (name, category, duration_min, price_ils, description, sort, active, days) VALUES (?,?,?,?,?,?,?,?)`
  await db.prepare(sql).bind(...values, ...(t.id ? [t.id] : [])).run()
}
