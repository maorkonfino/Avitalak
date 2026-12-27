import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { between } from '../src/db/appointments'
import { openSlots } from '../src/db/open'
import { getHours } from '../src/db/schedule'
import { getTreatment, listTreatments, type Treatment } from '../src/db/treatments'
import { addDays, toLocal, toUtc } from '../src/lib/time'
import { get, mails, post, signIn, wipe } from './helpers'

let owner: string
let treatment: Treatment
let date: string

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  await env.DB.exec('DELETE FROM outbox')
  treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  date = [...(await openSlots(env.DB, treatment, from, addDays(from, 14), Date.now()))][0]![0]
})

const all = () => between(env.DB, 0, Date.now() + 400 * 86_400_000)
const add = (time: string, extra: Record<string, string> = {}) =>
  post('/admin/appointments', { treatment: '3', date, time, name: 'נועה', phone: '0503333333', ...extra }, owner)

const PAGES = ['/admin', '/admin/appointments/new', '/admin/treatments', '/admin/hours']

describe('access', () => {
  it.each(PAGES)('keeps %s for the owner only', async (path) => {
    expect((await get(path)).status).toBe(302)
    expect((await get(path, await signIn('client@x.com'))).status).toBe(403)
    expect((await get(path, await signIn('owner@example.com'))).status).toBe(200)
  })
  it('refuses writes from a client', async () => {
    const client = await signIn('client@x.com')
    const res = await post('/admin/treatments', { name: 'x', category: 'brows', duration: '10', price: '1' }, client)
    expect(res.status).toBe(403)
  })
})

describe('calendar', () => {
  it('adds a walk-in with a name and phone only, without emailing anyone', async () => {
    expect((await add('10:00')).status).toBe(302)
    expect(await all()).toHaveLength(1)
    expect(await mails()).toHaveLength(0)
    expect(await (await get(`/admin?date=${date}`, owner)).text()).toContain('נועה')
  })
  it('reuses the client with the same phone number', async () => {
    await add('10:00')
    await add('11:00', { phone: '050-333-3333' })
    expect(new Set((await all()).map((a) => a.client_id)).size).toBe(1)
  })
  it('refuses an overlapping booking', async () => {
    await add('10:00')
    expect((await add('10:15')).status).toBe(409)
    expect(await all()).toHaveLength(1)
  })
  it('emails a client who has an address when moving and cancelling', async () => {
    await add('10:00', { email: 'noa@x.com' })
    const id = (await all())[0]!.id
    await post(`/admin/appointments/${id}/move`, { date, time: '12:00' }, owner)
    expect((await all())[0]!.start_ms).toBe(toUtc(date, 720))
    await post(`/admin/appointments/${id}/status`, { status: 'cancelled' }, owner)
    expect((await all())[0]!.status).toBe('cancelled')
    expect((await mails(`to_email = 'noa@x.com'`))).toHaveLength(3)
  })
  it('marks a no-show once the time has come', async () => {
    await add('10:00')
    await env.DB.prepare('UPDATE appointments SET start_ms = ?1, end_ms = ?1 + 1800000').bind(Date.now() - 3_600_000).run()
    const id = (await all())[0]!.id
    await post(`/admin/appointments/${id}/status`, { status: 'no_show' }, owner)
    expect((await all())[0]!.status).toBe('no_show')
  })
  it('does not revive a cancelled appointment', async () => {
    await add('10:00')
    const id = (await all())[0]!.id
    await post(`/admin/appointments/${id}/status`, { status: 'cancelled' }, owner)
    await post(`/admin/appointments/${id}/status`, { status: 'done' }, owner)
    expect((await all())[0]!.status).toBe('cancelled')
  })
})

describe('treatments', () => {
  const save = (extra: Record<string, string>) =>
    post('/admin/treatments', { name: 'חדש', category: 'brows', duration: '45', price: '99', sort: '5', active: 'on', ...extra }, owner)
  it('adds, edits and hides', async () => {
    await save({})
    const created = (await listTreatments(env.DB)).find((t) => t.name === 'חדש')!
    expect(created).toMatchObject({ duration_min: 45, price_ils: 99, days: null })
    await save({ id: String(created.id), price: '120', active: '', day1: 'on', day3: 'on' })
    expect(await getTreatment(env.DB, created.id)).toMatchObject({ price_ils: 120, active: 0, days: '1,3' })
    await env.DB.prepare('DELETE FROM treatments WHERE id = ?').bind(created.id).run()
  })
  it.each([[{ price: '-5' }], [{ duration: '0' }], [{ name: '' }], [{ category: 'other' }]])('rejects %o', async (bad) => {
    expect((await save(bad)).status).toBe(400)
    expect(await listTreatments(env.DB, { includeHidden: true })).toHaveLength(34)
  })
})

describe('hours', () => {
  it('closes a range of days and lists the bookings caught by it', async () => {
    await add('10:00')
    const res = await post('/admin/hours/override', { date, to: addDays(date, 1), kind: 'closed' }, owner)
    const html = await (await get(res.headers.get('location')!, owner)).text()
    expect(html).toContain('נועה')
    expect((await getHours(env.DB, date, addDays(date, 1))).overrides).toHaveLength(2)
    expect((await all())[0]!.status).toBe('booked')
  })
  it('replaces the weekly hours, with a break', async () => {
    await post('/admin/hours/weekly', { s0a: '09:00', e0a: '13:00', s0b: '14:00', e0b: '18:00' }, owner)
    const { weekly } = await getHours(env.DB, date, date)
    expect(weekly[0]).toMatchObject([{ start: 540, end: 780 }, { start: 840, end: 1080 }])
    expect(weekly[1]).toEqual([])
    await env.DB.exec('DELETE FROM weekly_hours')
    await env.DB.exec('INSERT INTO weekly_hours (weekday, start_min, end_min) VALUES (0,540,1080),(1,540,1080),(2,540,1080),(3,540,1080),(4,540,1080)')
  })
  it.each([
    [{ s0a: '10:00', e0a: '09:00' }],
    [{ s0a: '09:00', e0a: '13:00', s0b: '12:00', e0b: '18:00' }],
    [{ s0a: '09:00' }],
  ])('rejects the hours %o', async (fields) => {
    expect((await post('/admin/hours/weekly', fields, owner)).status).toBe(400)
    expect((await getHours(env.DB, date, date)).weekly[0]).toMatchObject([{ start: 540, end: 1080 }])
  })
})
