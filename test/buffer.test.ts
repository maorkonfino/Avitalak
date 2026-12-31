import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { book, forClient, move } from '../src/db/appointments'
import { createClient } from '../src/db/clients'
import { openSlots } from '../src/db/open'
import { getTreatment, type Treatment } from '../src/db/treatments'
import { toClock, toLocal, toUtc } from '../src/lib/time'
import { get, post, signIn, wipe } from './helpers'

const DATE = '2027-03-07' // a Sunday
const at = (h: number, m = 0) => toUtc(DATE, h * 60 + m)
const NOW = toUtc('2027-03-01', 9 * 60)
let treatment: Treatment // 30 minutes and a 30 minute break
let client: number

beforeEach(async () => {
  await wipe()
  await env.DB.exec('UPDATE treatments SET buffer_min = 30 WHERE id = 3')
  treatment = (await getTreatment(env.DB, 3))!
  client = (await createClient(env.DB, { name: 'דנה', phone: '0501234567' })).id
})
const reserve = (startMs: number, t = treatment) => book(env.DB, { clientId: client, treatment: t, startMs })
const free = async (t = treatment) =>
  ((await openSlots(env.DB, t, DATE, DATE, NOW)).get(DATE) ?? []).map((ms) => toClock(toLocal(ms).minutes))

describe('the break after a treatment', () => {
  it('is kept free after an appointment, and before the next one', async () => {
    await env.DB.exec('DELETE FROM overrides')
    await env.DB.prepare('INSERT INTO overrides (date, closed, start_min, end_min, address_id) VALUES (?, 0, 540, 780, ?)').bind(DATE, treatment.address_id).run()
    await reserve(at(11))
    const open = await free()
    expect(open).toContain('10:00') // ends 10:30, and its own break ends as the booked one starts
    expect(open).not.toContain('10:15')
    expect(open).not.toContain('11:45') // still the booked one's break
    expect(open).toContain('12:00')
    expect(open.at(-1)).toBe('12:30') // the break may run past closing
  })

  it('cannot be booked or dragged into', async () => {
    expect(await reserve(at(10))).not.toBeNull()
    expect(await reserve(at(10, 45))).toBeNull()
    expect(await reserve(at(9, 15))).toBeNull()
    const later = (await reserve(at(11)))!
    expect(await move(env.DB, later, at(10, 45))).toBe(false)
    expect(await move(env.DB, later, at(11, 15))).toBe(true)
  })

  it('stays with the appointment as booked when the treatment changes', async () => {
    await reserve(at(10))
    await env.DB.exec('UPDATE treatments SET buffer_min = 0 WHERE id = 3')
    expect(await reserve(at(10, 45), (await getTreatment(env.DB, 3))!)).toBeNull()
    expect((await forClient(env.DB, client))[0]!.buffer_min).toBe(30)
  })

  it('is 30 minutes for a new treatment, and set in its form', async () => {
    const owner = await signIn('owner@example.com')
    expect(await (await get('/admin/treatments?new=1', owner)).text()).toMatch(/name="buffer"[^>]*value="30"/)
    const fields = { id: '3', name: 'הרמת גבות', category: 'brows', duration: '30', price: '240', sort: '3', active: 'on' }
    await post('/admin/treatments', { ...fields, buffer: '15' }, owner)
    expect((await getTreatment(env.DB, 3))!.buffer_min).toBe(15)
    await post('/admin/treatments', fields, owner)
    expect((await getTreatment(env.DB, 3))!.buffer_min).toBe(15)
    expect((await post('/admin/treatments', { ...fields, buffer: '999' }, owner)).status).toBe(400)
  })
})
