import { calendarName, type AppointmentWithClient } from '../db/appointments'
import type { Interval, Override } from '../db/schedule'
import { toClock, toLocal } from '../lib/time'

/*
 * The calendar as columns of days, one pixel a minute, which works with no script:
 * every half hour is a link to a new appointment, and whatever is booked lies over it.
 * drag.js adds moving a booked one by dragging it, using the data attributes.
 */

type Span = { start_ms: number; end_ms: number }

export type GridData = {
  days: { date: string; weekday: string; number: number; today: boolean; href?: string }[]
  appointments: (AppointmentWithClient & { needs_follow_up?: number })[]
  google: Span[]
  weekly: Interval[][]
  overrides: Override[]
}

const STEP = 30

/** "יום רביעי", for what is said about a drag; the column heads have room for a letter only. */
const fullDay = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', weekday: 'long' })

/** Minutes of `date` covered by the span, cut at midnight; null if it does not touch the day. */
function within(span: Span, date: string): Interval | null {
  const from = toLocal(span.start_ms)
  const to = toLocal(span.end_ms)
  if (from.date > date || to.date < date || (to.date === date && to.minutes === 0 && from.date < date)) return null
  return { start: from.date < date ? 0 : from.minutes, end: to.date > date ? 1440 : to.minutes }
}

export function openHours(date: string, weekly: Interval[][], overrides: Override[]): Interval[] {
  const forDay = overrides.filter((o) => o.date === date)
  if (forDay.some((o) => o.closed)) return []
  const special = forDay.flatMap((o) => (o.start != null && o.end != null ? [{ start: o.start, end: o.end }] : []))
  return special.length ? special : (weekly[new Date(`${date}T00:00:00Z`).getUTCDay()] ?? [])
}

export function Grid({ days, appointments, google, weekly, overrides }: GridData) {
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
      busy: place(google),
    }
  })

  // 08:00 to 20:00, stretched to fit anything earlier or later; all-day entries do not stretch it.
  const timed = columns.flatMap((c) => [...c.open, ...c.booked, ...c.busy].filter((i) => i.end - i.start < 1440))
  const first = Math.floor(Math.min(8 * 60, ...timed.map((i) => i.start)) / 60) * 60
  const last = Math.ceil(Math.max(20 * 60, ...timed.map((i) => i.end)) / 60) * 60
  const at = (i: Interval) => `top:${Math.max(i.start, first) - first}px;height:${Math.min(i.end, last) - Math.max(i.start, first)}px`
  const steps = Array.from({ length: (last - first) / STEP }, (_, n) => first + n * STEP)
  const now = toLocal(Date.now())

  return (
    <div class={days.length > 1 ? 'cal cal-week' : 'cal'} data-first={String(first)}>
      <div class="cal-hours" aria-hidden="true">
        <div class="cal-head" />
        {steps.filter((m) => m % 60 === 0).map((m) => <div class="cal-hour">{toClock(m)}</div>)}
      </div>
      {columns.map((c) => {
        const head = (
          <>
            <span>{c.weekday}</span>
            <strong>{c.number}</strong>
          </>
        )
        return (
          <section class={c.today ? 'cal-day today' : 'cal-day'}>
            <h2 class="cal-head">{c.href ? <a href={c.href}>{head}</a> : <div>{head}</div>}</h2>
            <div class="cal-body" style={`height:${last - first}px`} data-date={c.date} data-label={`${fullDay.format(new Date(`${c.date}T00:00:00Z`))} ${c.date.slice(8)}.${c.date.slice(5, 7)}`}>
              {c.open.map((i) => <div class="cal-open" style={at(i)} />)}
              {steps.map((m) => (
                <a class="cal-slot" style={at({ start: m, end: m + STEP })} href={`/admin/appointments/new?date=${c.date}&time=${encodeURIComponent(toClock(m))}`}>
                  <span class="sr">תור חדש ב-{toClock(m)}</span>
                </a>
              ))}
              {c.busy.map((i) => <div class="cal-item cal-busy" style={at(i)}>תפוס</div>)}
              {c.booked.map((i) => (
                <a class={`cal-item cal-appt ${i.item.status}${i.item.confirmed_start === i.item.start_ms ? ' confirmed' : ''}`} style={at(i)} href={`/admin/appointments/${i.item.id}`}
                  draggable="false" data-move={i.item.status === 'booked' ? String(i.item.id) : undefined} data-name={i.item.client_name}>
                  <strong>{i.item.confirmed_start === i.item.start_ms && '✓ '}{calendarName(i.item)}</strong>
                  <span>{toClock(i.start)} · {i.item.treatment_name}</span>
                </a>
              ))}
              {c.today && now.minutes > first && now.minutes < last && <div class="cal-now" style={`top:${now.minutes - first}px`} />}
            </div>
          </section>
        )
      })}
    </div>
  )
}
