import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createClient } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import { get, post, signIn, wipe } from './helpers'

const DAY = 86_400_000
let owner: string
let client: number

const add = async (treatment: number, at: number, status = 'booked') =>
  (await env.DB.prepare(
    `INSERT INTO appointments (client_id, treatment_id, treatment_name, price_ils, address, start_ms, end_ms, status, created_at, updated_at)
     VALUES (?, ?, 'x', 1, 'x', ?, ?, ?, 0, 0) RETURNING id`,
  ).bind(client, treatment, at, at + 3_600_000, status).first<number>('id'))!
const calendar = async () => (await get('/admin', owner)).text()
const REMINDER = 'לקבוע המשך טיפול'

beforeEach(async () => {
  await wipe()
  await env.DB.exec('UPDATE treatments SET follow_up_id = NULL')
  await env.DB.exec('UPDATE treatments SET follow_up_id = 2 WHERE id = 1')
  owner = await signIn('owner@example.com')
  client = (await createClient(env.DB, { name: 'שירה לוי', phone: '0501234567' })).id
})

describe('reminding her to book the second session', () => {
  it('shows on the calendar from the day of the first, with a form already filled in', async () => {
    await add(1, Date.now() + 3 * DAY)
    expect(await calendar()).not.toContain(REMINDER)
    const id = await add(1, Date.now() - DAY)
    const html = await calendar()
    expect(html).toContain(REMINDER)
    expect(html).toContain('שירה לוי')
    expect(html).toContain(`href="/admin/appointments/new?follow=${id}"`)
    const form = await (await get(`/admin/appointments/new?follow=${id}`, owner)).text()
    expect(form).toContain('value="שירה לוי"')
    expect(form).toContain('value="0501234567"')
    expect(form).toMatch(/<option value="2" selected/)
  })

  it('goes away once the second is booked, or when she says it is not needed', async () => {
    const id = await add(1, Date.now() - DAY)
    const second = await add(2, Date.now() + 30 * DAY)
    expect(await calendar()).not.toContain(REMINDER)
    await env.DB.prepare("UPDATE appointments SET status = 'cancelled' WHERE id = ?").bind(second).run()
    expect(await calendar()).toContain(REMINDER)
    await post(`/admin/appointments/${id}/no-follow-up`, {}, owner)
    expect(await calendar()).not.toContain(REMINDER)
  })

  it('does not ask after a no-show or a cancellation', async () => {
    await add(1, Date.now() - DAY, 'no_show')
    await add(1, Date.now() - 2 * DAY, 'cancelled')
    expect(await calendar()).not.toContain(REMINDER)
  })

  it('marks the appointment in her calendar until the second is booked', async () => {
    const at = Date.now() + 3_600_000
    await add(1, at)
    const marked = async () => (await (await get('/admin', owner)).text()).includes('שירה לוי · לקבוע המשך')
    expect(await marked()).toBe(true)
    await add(2, at + 30 * DAY)
    expect(await marked()).toBe(false)
  })

  it('is chosen per treatment, and kept when the form does not send it', async () => {
    const fields = { id: '3', name: 'הרמת גבות', category: 'brows', duration: '30', price: '240', sort: '3', active: 'on' }
    await post('/admin/treatments', { ...fields, followUp: '2' }, owner)
    expect((await getTreatment(env.DB, 3))!.follow_up_id).toBe(2)
    await post('/admin/treatments', fields, owner)
    expect((await getTreatment(env.DB, 3))!.follow_up_id).toBe(2)
    await post('/admin/treatments', { ...fields, followUp: '' }, owner)
    expect((await getTreatment(env.DB, 3))!.follow_up_id).toBeNull()
  })

  it('says on the hours page that a day can be added', async () => {
    expect(await (await get('/admin/hours', owner)).text()).toContain('יום עבודה נוסף')
  })
})
