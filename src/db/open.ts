import { slotsFor } from '../lib/availability'
import { addDays, toLocal, toUtc } from '../lib/time'
import { inPart, type Part } from '../lib/waitlist'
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
  const busy = await busyBetween(db, toUtc(from, 0) - 86_400_000, toUtc(to, 0) + 2 * 86_400_000, opts.exceptId, !opts.admin)
  const treatmentDays = treatment.days ? treatment.days.split(',').map(Number) : null
  for (let date = from; date <= to; date = addDays(date, 1)) {
    const slots = slotsFor({
      date, durationMin: treatment.duration_min, bufferMin: treatment.buffer_min, stepMin: treatment.slot_step, treatmentId: treatment.id, addressId: treatment.address_id, treatmentDays, weekly, overrides, busy, settings, now, admin: opts.admin,
    })
    if (slots.length) result.set(date, slots)
  }
  return result
}

/** The same treatment can be asked about at two lengths, a first visit's and the usual one. */
export const slotKey = (t: Treatment) => `${t.id}:${t.duration_min}`

/** The free times on `date` of those treatments that have any, by `slotKey`; four queries however many are asked about. */
export async function openSlotsFor(db: D1Database, treatments: Treatment[], date: string, now: number): Promise<Map<string, number[]>> {
  const settings = await getSettings(db)
  const { weekly, overrides } = await getHours(db, date, date)
  const busy = await busyBetween(db, toUtc(date, 0) - 86_400_000, toUtc(date, 0) + 2 * 86_400_000)
  const fits = new Map<string, number[]>()
  for (const t of new Map(treatments.map((t) => [slotKey(t), t])).values()) {
    const treatmentDays = t.days ? t.days.split(',').map(Number) : null
    const slots = slotsFor({ date, durationMin: t.duration_min, bufferMin: t.buffer_min, stepMin: t.slot_step, treatmentId: t.id, addressId: t.address_id, treatmentDays, weekly, overrides, busy, settings, now })
    if (slots.length) fits.set(slotKey(t), slots)
  }
  return fits
}

export type Wish = { treatment: Treatment; from: string; to: string; part: Part }

/**
 * The first `limit` free times answering each wish, for her to offer: no notice period applies.
 * Four queries however many wishes there are.
 */
export async function matchTimes(db: D1Database, wishes: Wish[], now: number, limit: number): Promise<number[][]> {
  if (!wishes.length) return []
  const settings = await getSettings(db)
  const today = toLocal(now).date
  const first = wishes.map((w) => w.from).sort()[0]!
  const from = first < today ? today : first
  const to = wishes.map((w) => w.to).sort().at(-1)!
  const { weekly, overrides } = await getHours(db, from, to)
  const busy = await busyBetween(db, toUtc(from, 0) - 86_400_000, toUtc(to, 0) + 2 * 86_400_000)
  return wishes.map(({ treatment: t, from: start, to: end, part }) => {
    const treatmentDays = t.days ? t.days.split(',').map(Number) : null
    const found: number[] = []
    for (let date = start < today ? today : start; date <= end && found.length < limit; date = addDays(date, 1)) {
      const slots = slotsFor({ date, durationMin: t.duration_min, bufferMin: t.buffer_min, stepMin: t.slot_step, treatmentId: t.id, addressId: t.address_id, treatmentDays, weekly, overrides, busy, settings, now, admin: true })
      found.push(...slots.filter((s) => s > now && inPart(s, part)))
    }
    return found.length > limit ? found.slice(0, limit) : found
  })
}

export async function isOpen(db: D1Database, treatment: Treatment, startMs: number, now: number, exceptId?: number) {
  if (!Number.isSafeInteger(startMs) || Math.abs(startMs - now) > 400 * 86_400_000) return false
  const { date } = toLocal(startMs)
  return (await openSlots(db, treatment, date, date, now, { exceptId })).get(date)?.includes(startMs) ?? false
}
