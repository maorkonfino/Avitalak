import type { Treatment } from './treatments'

/** The extra minutes a first visit takes in the treatment's category; 0 for most categories. */
export async function firstVisitMinutes(db: D1Database, t: Treatment): Promise<number> {
  return (await db.prepare('SELECT first_visit_min FROM categories WHERE key = ?').bind(t.category).first<number>('first_visit_min')) ?? 0
}

export const longer = <T extends Treatment>(t: T, minutes: number): T => ({ ...t, duration_min: t.duration_min + minutes })

export type Answer = '1' | '0' | ''

/**
 * How long this booking takes. What the site already knows wins over what she answered;
 * `ask` means it knows nothing and there is no answer yet.
 */
export async function visit(db: D1Database, t: Treatment, clientId: number | undefined, answer: string) {
  const extra = await firstVisitMinutes(db, t)
  const known = extra > 0 && clientId != null && !!(await db
    .prepare(
      `SELECT 1 AS x FROM appointments a JOIN treatments x ON x.id = a.treatment_id
       WHERE a.client_id = ? AND x.category = ? AND a.status IN ('booked', 'done') LIMIT 1`,
    )
    .bind(clientId, t.category)
    .first())
  if (!extra || known) return { ask: false, first: '' as Answer, treatment: t }
  const first: Answer = answer === '1' || answer === '0' ? answer : ''
  return { ask: !first, first, treatment: first === '1' ? longer(t, extra) : t }
}
