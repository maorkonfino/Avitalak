import type { AppointmentWithClient } from '../db/appointments'
import type { Block } from '../db/blocks'
import type { Interval, Override } from '../db/schedule'
import { toClock, toLocal } from '../lib/time'

/*
 * The calendar as columns of days, one pixel a minute, with no script:
 * every half hour is a link, and whatever is booked or blocked lies over it.
 */

type Span = { start_ms: number; end_ms: number }

export type GridData = {
  days: { date: string; label: string; href?: string }[]
  appointments: AppointmentWithClient[]
  blocks: Block[]
  google: Span[]
  weekly: Interval[][]
  overrides: Override[]
}

const STEP = 30

/** Minutes of `date` covered by the span, cut at midnight; null if it does not touch the day. */
function within(span: Span, date: string): Interval | null {
  const from = toLocal(span.start_ms)
  const to = toLocal(span.end_ms)
  if (from.date > date || to.date < date || (to.date === date && to.minutes === 0 && from.date < date)) return null
  return { start: from.date < date ? 0 : from.minutes, end: to.date > date ? 1440 : to.minutes }
}

function openHours(date: string, weekly: Interval[][], overrides: Override[]): Interval[] {
  const forDay = overrides.filter((o) => o.date === date)
  if (forDay.some((o) => o.closed)) return []
  const special = forDay.flatMap((o) => (o.start != null && o.end != null ? [{ start: o.start, end: o.end }] : []))
  return special.length ? special : (weekly[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? [])
}

export function Grid({ days, appointments, blocks, google, weekly, overrides }: GridData) {
  const columns = days.map((d) => {
    const place = <T extends Span>(items: T[]) =>
      items.flatMap((item) => {
        const at = within(item, d.date)
        return at ? [{ item, ...at }] : []
      })
    return {
      ...d,
      open: openHours(d.date, weekly, overrides),
      booked: place(appointments.filter((a) => a.status !== 'cancelled')),
      blocked: place(blocks),
      busy: place(google),
    }
  })

  // 08:00 to 20:00, stretched to fit anything earlier or later; all-day entries do not stretch it.
  const timed = columns.flatMap((c) => [...c.open, ...c.booked, ...c.blocked, ...c.busy].filter((i) => i.end - i.start < 1440))
  const first = Math.floor(Math.min(8 * 60, ...timed.map((i) => i.start)) / 60) * 60
  const last = Math.ceil(Math.max(20 * 60, ...timed.map((i) => i.end)) / 60) * 60
  const at = (i: Interval) => `top:${Math.max(i.start, first) - first}px;height:${Math.min(i.end, last) - Math.max(i.start, first)}px`
  const steps = Array.from({ length: (last - first) / STEP }, (_, n) => first + n * STEP)

  return (
    <div class="cal-scroll">
      <div class={days.length > 1 ? 'cal cal-week' : 'cal'}>
        <div class="cal-hours" aria-hidden="true">
          <div class="cal-head" />
          {steps.filter((m) => m % 60 === 0).map((m) => <div class="cal-hour">{toClock(m)}</div>)}
        </div>
        {columns.map((c) => (
          <section class="cal-day">
            <h3 class="cal-head">{c.href ? <a href={c.href}>{c.label}</a> : c.label}</h3>
            <div class="cal-body" style={`height:${last - first}px`}>
              {c.open.map((i) => <div class="cal-open" style={at(i)} />)}
              {steps.map((m) => (
                <a class="cal-slot" style={at({ start: m, end: m + STEP })} href={`/admin/add?date=${c.date}&time=${encodeURIComponent(toClock(m))}`}>
                  <span class="sr">הוספה ב-{toClock(m)}</span>
                </a>
              ))}
              {c.busy.map((i) => <div class="cal-item cal-busy" style={at(i)}>תפוס ביומן Google</div>)}
              {c.blocked.map((i) => (
                <a class="cal-item cal-block" style={at(i)} href={`/admin/blocks/${i.item.id}`}>{i.item.note || 'חסום'}</a>
              ))}
              {c.booked.map((i) => (
                <a class={`cal-item cal-appt ${i.item.status}`} style={at(i)} href={`/admin/appointments/${i.item.id}`}>
                  <strong>{toClock(i.start)}</strong> {i.item.client_name}
                  <br />
                  {i.item.treatment_name}
                </a>
              ))}
            </div>
          </section>
        ))}
      </div>
    </div>
  )
}
