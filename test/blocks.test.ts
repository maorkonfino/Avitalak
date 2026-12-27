import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { feedToken } from '../src/admin/system'
import { openSlots } from '../src/db/open'
import { getTreatment, type Treatment } from '../src/db/treatments'
import { addDays, toClock, toLocal, toUtc } from '../src/lib/time'
import { get, post, signIn, wipe } from './helpers'

let owner: string
let treatment: Treatment
let date: string

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  date = [...(await openSlots(env.DB, treatment, from, addDays(from, 14), Date.now()))][0]![0]
})

const offered = async (admin = false) =>
  ((await openSlots(env.DB, treatment, date, date, Date.now(), { admin })).get(date) ?? []).map((ms) => toClock(toLocal(ms).minutes))
const block = (extra: Record<string, string> = {}) =>
  post('/admin/blocks', { date, from: '10:00', to: '11:00', note: 'צהריים', ...extra }, owner)
const blockId = async () => (await env.DB.prepare('SELECT id FROM blocks').first<{ id: number }>())!.id
const calendar = async (view = 'day') => (await get(`/admin?date=${date}&view=${view}`, owner)).text()

describe('blocked time', () => {
  it('is not offered to clients, and she can still book over it herself', async () => {
    expect((await block()).headers.get('location')).toBe(`/admin?date=${date}`)
    expect(await offered()).not.toContain('10:00')
    expect(await offered()).toContain('11:00')
    expect(await offered(true)).toContain('10:00')
  })
  it('can take the whole day', async () => {
    await block({ allDay: 'on', from: '', to: '' })
    expect(await offered()).toEqual([])
  })
  it('refuses an end before the start', async () => {
    expect((await block({ from: '12:00', to: '11:00' })).status).toBe(400)
    expect(await offered()).toContain('10:00')
  })
  it('shows on the calendar, day and week, and can be removed', async () => {
    await block()
    expect(await calendar()).toContain('צהריים')
    expect(await calendar('week')).toContain('צהריים')
    await post(`/admin/blocks/${await blockId()}/delete`, {}, owner)
    expect(await offered()).toContain('10:00')
    expect(await calendar()).not.toContain('צהריים')
  })
  it('reaches the calendar on her phone', async () => {
    await block()
    const ics = await (await get(`/calendar/${await feedToken(env)}.ics`)).text()
    expect(ics).toContain('SUMMARY:צהריים')
  })
  it('is for the owner only', async () => {
    const client = await signIn('client@x.com')
    expect((await post('/admin/blocks', { date, from: '10:00', to: '11:00' }, client)).status).toBe(403)
  })
})

describe('the calendar grid', () => {
  it('offers every half hour to tap', async () => {
    expect(await calendar()).toContain(`/admin/add?date=${date}&amp;time=10%3A30`)
  })
  it('shows when Google says she is busy', async () => {
    await env.DB.prepare('INSERT INTO calendar_busy VALUES (?, ?)').bind(toUtc(date, 600), toUtc(date, 660)).run()
    expect(await calendar()).toContain('תפוס ביומן Google')
  })
  it('places an appointment at its time and length', async () => {
    await post('/admin/appointments', { treatment: '3', date, time: '09:00', name: 'נועה', phone: '0503333333' }, owner)
    // The grid starts at 08:00, one pixel a minute.
    expect(await calendar()).toContain(`top:60px;height:${treatment.duration_min}px`)
  })
  it('carries the tapped time into a new appointment or block', async () => {
    const add = await (await get(`/admin/add?date=${date}&time=10:30`, owner)).text()
    expect(add).toContain(`/admin/appointments/new?date=${date}&amp;time=10%3A30`)
    expect(add).toContain('value="10:30"')
    const page = await (await get(`/admin/appointments/new?date=${date}&time=10:30&treatment=3`, owner)).text()
    expect(page).toContain('value="10:30"')
  })
})
