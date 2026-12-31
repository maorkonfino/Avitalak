import { describe, expect, it } from 'vitest'
import { slotsFor, type SlotInput } from '../src/lib/availability'
import { toLocal, toUtc } from '../src/lib/time'

const DATE = '2027-01-10' // a Sunday
const at = (h: number, m = 0, date = DATE) => toUtc(date, h * 60 + m)
const hours = (...spans: [number, number][]) => {
  const day = spans.map(([s, e]) => ({ start: s * 60, end: e * 60 }))
  return Array.from({ length: 7 }, (_, i) => (i === 6 ? [] : day))
}
const input = (over: Partial<SlotInput> = {}): SlotInput => ({
  date: DATE,
  durationMin: 60,
  treatmentDays: null,
  weekly: hours([9, 12]),
  overrides: [],
  busy: [],
  settings: { slotStep: 15, horizonDays: 60, noticeHours: 12 },
  now: at(9, 0, '2027-01-01'),
  ...over,
})
const clock = (slots: number[]) =>
  slots.map((ms) => {
    const { minutes } = toLocal(ms)
    return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
  })
const booked = [{ start_ms: at(10), end_ms: at(10, 30) }]

describe('slotsFor', () => {
  it('offers every step that fits inside opening hours', () => {
    const got = clock(slotsFor(input()))
    expect(got).toHaveLength(9)
    expect([got[0], got.at(-1)]).toEqual(['09:00', '11:00'])
  })
  it('skips times overlapping a booking but keeps touching ones', () => {
    const got = clock(slotsFor(input({ durationMin: 60, busy: booked })))
    expect(got).toEqual(['09:00', '10:30', '10:45', '11:00'])
  })
  it('leaves room for its own break before what is booked', () => {
    const got = clock(slotsFor(input({ busy: booked, durationMin: 30, bufferMin: 30 })))
    expect(got).toEqual(['09:00', '10:30', '10:45', '11:00', '11:15', '11:30'])
  })
  it('never spans a break', () => {
    const got = clock(slotsFor(input({ weekly: hours([9, 10], [11, 12]) })))
    expect(got).toEqual(['09:00', '11:00'])
  })
  it('returns nothing on a closed day', () => {
    expect(slotsFor(input({ overrides: [{ date: DATE, closed: true }] }))).toEqual([])
  })
  it('opens a normally closed day for extra hours', () => {
    const saturday = '2027-01-16'
    const got = slotsFor(input({ date: saturday, overrides: [{ date: saturday, closed: false, start: 600, end: 660 }] }))
    expect(clock(got)).toEqual(['10:00'])
  })
  it('respects the treatment days', () => {
    expect(slotsFor(input({ treatmentDays: [1, 2] }))).toEqual([])
  })
  it('requires the minimum notice', () => {
    const got = clock(slotsFor(input({ now: at(22, 0, '2027-01-09') })))
    expect(got[0]).toBe('10:00')
  })
  it('stops at the booking horizon', () => {
    expect(slotsFor(input({ now: at(9, 0, '2026-11-10') }))).toEqual([])
  })
  it('lets management ignore notice and horizon', () => {
    expect(slotsFor(input({ now: at(22, 0, '2027-02-09'), admin: true }))).toHaveLength(9)
  })
  it('keeps local times on the day the clocks move', () => {
    const date = '2027-03-26' // a Friday
    const got = slotsFor(input({ date, now: at(9, 0, '2027-03-01') }))
    expect(toLocal(got[0]!).minutes).toBe(540)
  })
})
