import { describe, expect, it } from 'vitest'
import { addDays, toLocal, toUtc } from '../src/lib/time'

describe('time in Asia/Jerusalem', () => {
  it('converts winter local time (UTC+2)', () => {
    expect(toUtc('2027-01-10', 9 * 60)).toBe(Date.UTC(2027, 0, 10, 7, 0))
  })
  it('converts summer local time (UTC+3)', () => {
    expect(toUtc('2027-07-11', 9 * 60)).toBe(Date.UTC(2027, 6, 11, 6, 0))
  })
  it.each(['2027-03-26', '2027-10-31'])('round-trips on the clock-change day %s', (date) => {
    expect(toLocal(toUtc(date, 600))).toMatchObject({ date, minutes: 600 })
  })
  it('gives the weekday, Sunday being 0', () => {
    expect(toLocal(toUtc('2027-01-10', 600)).weekday).toBe(0)
  })
  it('adds days across a month end', () => {
    expect(addDays('2027-02-28', 1)).toBe('2027-03-01')
  })
})
