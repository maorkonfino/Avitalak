import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import { book, getAppointment } from '../src/db/appointments'
import { createClient } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import { get, post, signIn } from './helpers'

let owner: string
let appointment: number
const page = async (path: string, cookie = '') => (await get(path, cookie)).text()
const NAME = 'שפם לבדיקה'

beforeAll(async () => {
  owner = await signIn('owner@example.com')
  await env.DB.prepare('UPDATE treatments SET name = ? WHERE id = 3').bind(NAME).run()
  const client = await createClient(env.DB, { name: 'דנה', phone: '0501234567' })
  appointment = (await book(env.DB, { clientId: client.id, treatment: (await getTreatment(env.DB, 3))!, startMs: Date.now() + 100 * 3_600_000, gapMin: 0 }))!
  await env.DB.prepare("INSERT INTO waitlist (client_id, treatment_id, date, created_at) VALUES (?, 3, '2099-01-01', 0)").bind(client.id).run()
})

describe('removing a treatment', () => {
  it('asks first, saying how many appointments are still coming', async () => {
    const html = await page('/admin/treatments?id=3', owner)
    expect(html).toContain('action="/admin/treatments/3/delete"')
    expect(html).toMatch(/<details[\s\S]*מחיקת הטיפול[\s\S]*תורים עתידיים: 1[\s\S]*כן, למחוק/)
    expect(await page('/admin/treatments?new=1', owner)).not.toContain('מחיקת הטיפול')
  })

  it('can be done from the list itself, after confirming', async () => {
    const row = (await page('/admin/treatments', owner)).split(NAME)[1]!.split('</li>')[0]!
    expect(row).toMatch(/<details[\s\S]*מחיקה[\s\S]*תורים עתידיים: 1[\s\S]*action="\/admin\/treatments\/3\/delete"[\s\S]*כן, למחוק/)
  })

  it('is only for her', async () => {
    expect((await post('/admin/treatments/3/delete', {})).status).toBe(302)
    expect(await page('/admin/treatments', owner)).toContain(NAME)
  })

  it('takes it off the lists and the site, and keeps what was already booked', async () => {
    expect((await post('/admin/treatments/3/delete', {}, owner)).status).toBe(302)
    expect(await page('/admin/treatments', owner)).not.toContain(NAME)
    expect(await page('/admin/appointments/new', owner)).not.toContain(NAME)
    expect(await page('/')).not.toContain(NAME)
    expect((await get('/book/3')).status).toBe(404)
    expect((await getAppointment(env.DB, appointment))!.treatment_name).toBe(NAME)
    expect((await get(`/admin/appointments/${appointment}`, owner)).status).toBe(200)
    expect(await env.DB.prepare('SELECT count(*) AS n FROM waitlist').first('n')).toBe(0)
  })

  it('leaves its category deletable once nothing else is in it', async () => {
    await post('/admin/categories', { name: 'זמנית' }, owner)
    const { key } = (await env.DB.prepare("SELECT key FROM categories WHERE name = 'זמנית'").first<{ key: string }>())!
    await post('/admin/treatments', { name: 'x', category: key, duration: '30', price: '1', sort: '1' }, owner)
    const { id } = (await env.DB.prepare('SELECT id FROM treatments WHERE category = ?').bind(key).first<{ id: number }>())!
    await post(`/admin/treatments/${id}/delete`, {}, owner)
    expect((await post(`/admin/categories/${key}/delete`, {}, owner)).status).toBe(302)
  })
})
