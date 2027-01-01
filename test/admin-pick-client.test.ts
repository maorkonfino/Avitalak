import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createClient } from '../src/db/clients'
import { addDays, toLocal } from '../src/lib/time'
import { get, post, signIn, wipe } from './helpers'

let owner: string
let id: number
beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  id = (await createClient(env.DB, { name: 'דנה לוי', phone: '0501234567', email: 'dana@x.com' })).id
})
const when = () => ({ treatment: '3', date: addDays(toLocal(Date.now()).date, 5), time: '10:00' })
const booked = () => env.DB.prepare('SELECT client_id FROM appointments').first<number>('client_id')
const count = () => env.DB.prepare('SELECT count(*) AS n FROM clients').first<number>('n')

describe('booking for a client from her list', () => {
  it('offers the clients in a searchable list', async () => {
    const html = await (await get('/admin/appointments/new', owner)).text()
    expect(html).toContain('data-clients')
    expect(html).toContain('type="search"')
    expect(html).toMatch(new RegExp(`data-id="${id}" data-name="דנה לוי" data-phone="0501234567" data-email="dana@x.com"`))
    expect(html).toContain('name="clientId"')
  })

  it('books the chosen one, even with no phone on their card', async () => {
    await env.DB.prepare("UPDATE clients SET phone = '', email = NULL WHERE id = ?").bind(id).run()
    const before = await count()
    const res = await post('/admin/appointments', { ...when(), clientId: String(id), name: 'דנה לוי', phone: '', email: '' }, owner)
    expect(res.status).toBe(302)
    expect(await booked()).toBe(id)
    expect(await count()).toBe(before)
  })

  it('still takes a new client typed by hand', async () => {
    await post('/admin/appointments', { ...when(), clientId: '', name: 'חדשה', phone: '0529999999', email: '' }, owner)
    expect(await booked()).not.toBe(id)
  })
})
