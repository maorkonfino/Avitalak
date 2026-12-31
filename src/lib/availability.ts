import type { Interval, Override, Settings } from '../db/schedule'
import { addDays, toLocal, toUtc } from './time'

export type SlotInput = {
  date: string
  durationMin: number
  treatmentDays: number[] | null
  /** The clinic the treatment is given in. */
  addressId?: number
  treatmentId?: number
  /** The break she needs after this treatment. */
  bufferMin?: number
  /** Between offered start times, when this treatment has its own. */
  stepMin?: number | null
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
  const { date, durationMin, treatmentDays, addressId, treatmentId, bufferMin = 0, stepMin, weekly, overrides, busy, settings, now, admin } = input
  const today = toLocal(now).date
  if (!admin && (date < today || date > addDays(today, settings.horizonDays))) return []

  const weekday = new Date(`${date}T00:00:00Z`).getUTCDay()
  const forDay = overrides.filter((o) => o.date === date)
  if (forDay.some((o) => o.closed)) return []
  const special = forDay.flatMap((o) => (o.start != null && o.end != null ? [{ start: o.start, end: o.end, address: o.address, treatments: o.treatments }] : []))
  // A day she opened for this treatment by name is open for it, whatever weekdays it usually keeps.
  const named = treatmentId !== undefined && special.some((i) => i.treatments?.includes(treatmentId))
  if (treatmentDays && !treatmentDays.includes(weekday) && !named) return []
  // Special hours replace the whole day, for both clinics: she can only be where they say.
  const hours: (Interval & { treatments?: number[] })[] = special.length ? special : (weekly[weekday] ?? [])
  const open = hours.filter(
    (i) => (i.address === undefined || addressId === undefined || i.address === addressId) &&
      (!i.treatments || treatmentId === undefined || i.treatments.includes(treatmentId)),
  )

  const earliest = admin ? -Infinity : now + settings.noticeHours * 60 * MINUTE
  const after = bufferMin * MINUTE
  const slots: number[] = []
  for (const { start, end } of open) {
    // Clocks change at night, never inside opening hours, so one conversion per interval is enough.
    const opens = toUtc(date, start)
    for (let m = start; m + durationMin <= end; m += stepMin || settings.slotStep) {
      const from = opens + (m - start) * MINUTE
      const to = from + durationMin * MINUTE
      if (from < earliest) continue
      // A booked one arrives with its own break already counted into its end.
      if (busy.some((b) => from < b.end_ms && to + after > b.start_ms)) continue
      slots.push(from)
    }
  }
  return slots
}
