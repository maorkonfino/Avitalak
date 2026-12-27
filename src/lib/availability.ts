import type { Interval, Override, Settings } from '../db/schedule'
import { addDays, toLocal, toUtc } from './time'

export type SlotInput = {
  date: string
  durationMin: number
  treatmentDays: number[] | null
  /** The clinic the treatment is given in. */
  addressId?: number
  weekly: Interval[][]
  overrides: Override[]
  busy: { start_ms: number; end_ms: number }[]
  settings: Settings
  now: number
  /** Management books without the notice period or horizon. */
  admin?: boolean
}

const MINUTE = 60_000

export function slotsFor(input: SlotInput): number[] {
  const { date, durationMin, treatmentDays, addressId, weekly, overrides, busy, settings, now, admin } = input
  const today = toLocal(now).date
  if (!admin && (date < today || date > addDays(today, settings.horizonDays))) return []

  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  if (treatmentDays && !treatmentDays.includes(weekday)) return []

  const forDay = overrides.filter((o) => o.date === date)
  if (forDay.some((o) => o.closed)) return []
  const special = forDay.flatMap((o) => (o.start != null && o.end != null ? [{ start: o.start, end: o.end, address: o.address }] : []))
  // Special hours replace the whole day, for both clinics: she can only be where they say.
  const open = (special.length ? special : (weekly[weekday] ?? [])).filter(
    (i) => i.address === undefined || addressId === undefined || i.address === addressId,
  )

  const earliest = admin ? -Infinity : now + settings.noticeHours * 60 * MINUTE
  const gap = settings.gapMin * MINUTE
  const slots: number[] = []
  for (const { start, end } of open) {
    // Clocks change at night, never inside opening hours, so one conversion per interval is enough.
    const opens = toUtc(date, start)
    for (let m = start; m + durationMin <= end; m += settings.slotStep) {
      const from = opens + (m - start) * MINUTE
      const to = from + durationMin * MINUTE
      if (from < earliest) continue
      if (busy.some((b) => from < b.end_ms + gap && to + gap > b.start_ms)) continue
      slots.push(from)
    }
  }
  return slots
}
