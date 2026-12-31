import { getClientByEmail } from './clients'
import type { Treatment } from './treatments'

/** The treatments this visitor may see and book: some categories are only for those she marked as regulars. */
export async function visibleTo<T extends Treatment>(db: D1Database, treatments: T[], email: string | undefined): Promise<T[]> {
  const { results } = await db.prepare('SELECT key FROM categories WHERE permanent_only = 1').all<{ key: string }>()
  if (!results.length || (email && (await getClientByEmail(db, email))?.permanent)) return treatments
  const kept = new Set(results.map((r) => r.key))
  return treatments.filter((t) => !kept.has(t.category))
}

export const mayBook = async (db: D1Database, t: Treatment, email: string | undefined) => (await visibleTo(db, [t], email)).length > 0
