export const CATEGORIES = {
  brows: 'גבות',
  lashes: 'ריסים',
  nails: 'ציפורניים',
  packages: 'חבילות טיפולים',
  specials: 'מיוחדים',
  courses: 'קורסים',
} as const

export type Category = keyof typeof CATEGORIES

export type Treatment = {
  id: number
  name: string
  category: Category
  duration_min: number
  price_ils: number
  description: string
  sort: number
  active: number
  /** Comma-separated weekdays (0 = Sunday), or null for any open day. */
  days: string | null
  return_weeks: number | null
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
  const values = [t.name, t.category, t.duration_min, t.price_ils, t.description, t.sort, t.active, t.days, t.return_weeks ?? null]
  const sql = t.id
    ? `UPDATE treatments SET name=?, category=?, duration_min=?, price_ils=?, description=?, sort=?, active=?, days=?, return_weeks=? WHERE id=?`
    : `INSERT INTO treatments (name, category, duration_min, price_ils, description, sort, active, days, return_weeks) VALUES (?,?,?,?,?,?,?,?,?)`
  await db.prepare(sql).bind(...values, ...(t.id ? [t.id] : [])).run()
}
