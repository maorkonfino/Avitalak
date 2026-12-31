/** `address` is the clinic the time is spent in. */
export type Interval = { start: number; end: number; address?: number }
export type Override = { id?: number; date: string; closed: boolean; start?: number; end?: number; address?: number; treatments?: number[] }
export type Settings = { slotStep: number; horizonDays: number; noticeHours: number }

export async function getSettings(db: D1Database): Promise<Settings> {
  const { results } = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>()
  const map = new Map(results.map((r) => [r.key, Number(r.value)]))
  return {
    slotStep: map.get('slotStep') ?? 15,
    horizonDays: map.get('horizonDays') ?? 60,
    noticeHours: map.get('noticeHours') ?? 24,
  }
}

/** Weekly hours indexed by weekday, and the overrides dated `from`..`to` inclusive. */
export async function getHours(db: D1Database, from: string, to: string): Promise<{ weekly: Interval[][]; overrides: Override[] }> {
  const week = await db
    .prepare('SELECT weekday, start_min, end_min, address_id FROM weekly_hours ORDER BY weekday, start_min')
    .all<{ weekday: number; start_min: number; end_min: number; address_id: number }>()
  const special = await db
    .prepare('SELECT * FROM overrides WHERE date BETWEEN ? AND ? ORDER BY date, start_min')
    .bind(from, to)
    .all<{ id: number; date: string; closed: number; start_min: number | null; end_min: number | null; address_id: number | null; treatments: string | null }>()
  const weekly: Interval[][] = Array.from({ length: 7 }, () => [])
  for (const r of week.results) weekly[r.weekday]!.push({ start: r.start_min, end: r.end_min, address: r.address_id })
  const overrides = special.results.map((r) => ({
    id: r.id,
    date: r.date,
    closed: r.closed === 1,
    start: r.start_min ?? undefined,
    end: r.end_min ?? undefined,
    address: r.address_id ?? undefined,
    treatments: r.treatments ? r.treatments.split(',').map(Number) : undefined,
  }))
  return { weekly, overrides }
}
