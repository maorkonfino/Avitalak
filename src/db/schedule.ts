export type Interval = { start: number; end: number }
export type Override = { id?: number; date: string; closed: boolean; start?: number; end?: number }
export type Settings = { slotStep: number; horizonDays: number; noticeHours: number; gapMin: number }

export async function getSettings(db: D1Database): Promise<Settings> {
  const { results } = await db.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>()
  const map = new Map(results.map((r) => [r.key, Number(r.value)]))
  return {
    slotStep: map.get('slotStep') ?? 15,
    horizonDays: map.get('horizonDays') ?? 60,
    noticeHours: map.get('noticeHours') ?? 12,
    gapMin: map.get('gapMin') ?? 0,
  }
}

/** Weekly hours indexed by weekday, and the overrides dated `from`..`to` inclusive. */
export async function getHours(db: D1Database, from: string, to: string): Promise<{ weekly: Interval[][]; overrides: Override[] }> {
  const week = await db
    .prepare('SELECT weekday, start_min, end_min FROM weekly_hours ORDER BY weekday, start_min')
    .all<{ weekday: number; start_min: number; end_min: number }>()
  const special = await db
    .prepare('SELECT * FROM overrides WHERE date BETWEEN ? AND ? ORDER BY date, start_min')
    .bind(from, to)
    .all<{ id: number; date: string; closed: number; start_min: number | null; end_min: number | null }>()
  const weekly: Interval[][] = Array.from({ length: 7 }, () => [])
  for (const r of week.results) weekly[r.weekday]!.push({ start: r.start_min, end: r.end_min })
  const overrides = special.results.map((r) => ({
    id: r.id,
    date: r.date,
    closed: r.closed === 1,
    start: r.start_min ?? undefined,
    end: r.end_min ?? undefined,
  }))
  return { weekly, overrides }
}
