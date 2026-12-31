import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openSlots } from '../src/db/open'
import { getSettings } from '../src/db/schedule'
import { getTreatment } from '../src/db/treatments'
import { toClock, toLocal, toUtc } from '../src/lib/time'
import { get, post, signIn, wipe } from './helpers'

const DATE = '2027-03-07'
const NOW = toUtc('2027-03-01', 9 * 60)
const fields = { id: '3', name: 'הרמת גבות', category: 'brows', duration: '30', price: '240', sort: '3', active: 'on' }

beforeEach(async () => {
  await wipe()
  const t = (await getTreatment(env.DB, 3))!
  await env.DB.prepare('INSERT INTO overrides (date, closed, start_min, end_min, address_id) VALUES (?, 0, 540, 720, ?)').bind(DATE, t.address_id).run()
})
afterEach(() => env.DB.exec('UPDATE treatments SET slot_step = NULL'))

const offered = async () =>
  (await openSlots(env.DB, (await getTreatment(env.DB, 3))!, DATE, DATE, NOW)).get(DATE)!.map((ms) => toClock(toLocal(ms).minutes))

describe('the gap between offered times', () => {
  it('is the general one unless the treatment has its own', async () => {
    expect((await offered()).slice(0, 2)).toEqual(['09:00', '09:15'])
    await env.DB.exec('UPDATE treatments SET slot_step = 60 WHERE id = 3')
    expect(await offered()).toEqual(['09:00', '10:00', '11:00'])
  })

  it('is set in the treatment form, kept when not sent, and cleared when emptied', async () => {
    const owner = await signIn('owner@example.com')
    const step = async () => (await getTreatment(env.DB, 3))!.slot_step
    expect(await (await get('/admin/treatments?id=3', owner)).text()).toContain('name="step"')
    await post('/admin/treatments', { ...fields, step: '60' }, owner)
    expect(await step()).toBe(60)
    await post('/admin/treatments', fields, owner)
    expect(await step()).toBe(60)
    await post('/admin/treatments', { ...fields, step: '' }, owner)
    expect(await step()).toBeNull()
    expect((await post('/admin/treatments', { ...fields, step: '2' }, owner)).status).toBe(400)
  })

  it('can be two hours in the general setting too', async () => {
    const owner = await signIn('owner@example.com')
    const save = (slotStep: string) => post('/admin/settings', { slotStep, horizonDays: '60', noticeHours: '12' }, owner)
    expect((await save('120')).status).toBe(302)
    expect((await getSettings(env.DB)).slotStep).toBe(120)
    await save('15')
  })
})

describe('the length of a treatment', () => {
  it('can be as long as a course', async () => {
    const owner = await signIn('owner@example.com')
    const before = (await getTreatment(env.DB, 3))!.duration_min
    expect(await (await get('/admin/treatments?id=3', owner)).text()).not.toMatch(/name="duration"[^>]*max=/)
    expect((await post('/admin/treatments', { ...fields, duration: '1080' }, owner)).status).toBe(302)
    expect((await getTreatment(env.DB, 3))!.duration_min).toBe(1080)
    await post('/admin/treatments', { ...fields, duration: String(before) }, owner)
  })
})
