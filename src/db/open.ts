import { slotsFor } from '../lib/availability'
import { addDays, toLocal, toUtc } from '../lib/time'
import { busyBetween } from './appointments'
import { getHours, getSettings } from './schedule'
import type { Treatment } from './treatments'

/** Free start times per date, for the dates `from`..`to` that have any. Three queries whatever the range. */
export async function openSlots(
  db: D1Database,
  treatment: Treatment,
  from: string,
  to: string,
  now: number,
  opts: { admin?: boolean; exceptId?: number } = {},
): Promise<Map<string, number[]>> {
  const settings = await getSettings(db)
  const today = toLocal(now).date
  if (!opts.admin) {
    const last = addDays(today, settings.horizonDays)
    if (from < today) from = today
    if (to > last) to = last
  }
  const result = new Map<string, number[]>()
  if (from > to) return result
  const { weekly, overrides } = await getHours(db, from, to)
  const busy = await busyBetween(db, toUtc(from, 0) - 86_400_000, toUtc(to, 0) + 2 * 86_400_000, opts.exceptId)
  const treatmentDays = treatment.days ? treatment.days.split(',').map(Number) : null
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const slots = slotsFor({
      date, durationMin: treatment.duration_min, treatmentDays, weekly, overrides, busy, settings, now, admin: opts.admin,
    })
    if (slots.length) result.set(date, slots)
  }
  return result
}

export async function isOpen(db: D1Database, treatment: Treatment, startMs: number, now: number, exceptId?: number) {
  if (!Number.isSafeInteger(startMs) || Math.abs(startMs - now) > 400 * 86_400_000) return false
  const { date } = toLocal(startMs)
  return (await openSlots(db, treatment, date, date, now, { exceptId })).get(date)?.includes(startMs) ?? false
}
