import { getClientByEmail } from './clients'
import type { Treatment } from './treatments'

/** The treatments this visitor may see and book: some are only for those she marked as regulars. */
export async function visibleTo<T extends Treatment>(db: D1Database, treatments: T[], email: string | undefined): Promise<T[]> {
  if (!treatments.some((t) => t.permanent_only) || (email && (await getClientByEmail(db, email))?.permanent)) return treatments
  return treatments.filter((t) => !t.permanent_only)
}

export const mayBook = async (db: D1Database, t: Treatment, email: string | undefined) => (await visibleTo(db, [t], email)).length > 0
