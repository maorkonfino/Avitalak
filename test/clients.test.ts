import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createClient } from '../src/db/clients'
import { get, post, signIn, wipe } from './helpers'

let owner: string

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
})

const DAY = 86_400_000

async function visit(clientId: number, daysFromNow: number, status = 'booked', price = 240) {
  const start = Date.now() + daysFromNow * DAY
  const row = await env.DB.prepare(
    `INSERT INTO appointments (client_id, treatment_id, treatment_name, price_ils, start_ms, end_ms, status, created_at, updated_at)
     VALUES (?1, 3, 'הרמת גבות', ?2, ?3, ?3 + 1800000, ?4, 0, 0) RETURNING id`,
  ).bind(clientId, price, start, status).first<{ id: number }>()
  return row!.id
}
const newClient = () => createClient(env.DB, { name: 'נועה', phone: '050-1112222', email: 'noa@x.com' })
const text = async (path: string, cookie: string) => (await get(path, cookie)).text()
const notes = async () => (await env.DB.prepare('SELECT note FROM appointments ORDER BY id').all<{ note: string }>()).results.map((r) => r.note)

describe('client card', () => {
  it('sums up past visits, leaving out cancelled, missed and future ones', async () => {
    const c = await newClient()
    await visit(c.id, -30, 'done', 240)
    await visit(c.id, -10, 'booked', 80)
    await visit(c.id, -5, 'cancelled', 999)
    await visit(c.id, -4, 'no_show', 999)
    await visit(c.id, 5, 'booked', 70)
    const html = await text(`/admin/clients/${c.id}`, owner)
    expect(html).toContain('2 ביקורים')
    expect(html).toContain('320 ₪')
    expect(html).toContain('התור הבא')
    expect(html.indexOf('היסטוריית טיפולים')).toBeLessThan(html.indexOf('עריכת פרטים'))
  })
  it('keeps a note for a visit', async () => {
    const c = await newClient()
    const id = await visit(c.id, -3, 'done')
    const res = await post(`/admin/appointments/${id}/note`, { note: 'גוון חום בהיר', back: 'client' }, owner)
    expect(res.headers.get('location')).toBe(`/admin/clients/${c.id}`)
    expect(await notes()).toEqual(['גוון חום בהיר'])
    expect(await text(`/admin/clients/${c.id}`, owner)).toContain('גוון חום בהיר')
    expect(await text(`/admin/appointments/${id}`, owner)).toContain('גוון חום בהיר')
  })
  it('lets only the owner write notes', async () => {
    const c = await newClient()
    const id = await visit(c.id, -3, 'done')
    const other = await signIn('noa@x.com')
    await post(`/admin/appointments/${id}/note`, { note: 'x' }, other)
    await post(`/admin/appointments/${id}/note`, { note: 'x' })
    expect(await notes()).toEqual([''])
  })
})

describe('client list', () => {
  it('shows when each client last came and when they come next', async () => {
    const c = await newClient()
    await visit(c.id, -10, 'done')
    await visit(c.id, 5)
    const html = await text('/admin/clients', owner)
    expect(html).toContain('ביקור אחרון')
    expect(html).toContain('התור הבא')
    expect(html).toContain('href="/admin/clients/new"')
  })
  it('adds a client by hand', async () => {
    const res = await post('/admin/clients', { name: 'דנה', phone: '050-9998888', email: '' }, owner)
    expect(res.status).toBe(302)
    const row = await env.DB.prepare('SELECT * FROM clients').first<Record<string, unknown>>()
    expect(row).toMatchObject({ name: 'דנה', phone: '050-9998888', email: null, marketing_opt_in: 0 })
    expect(res.headers.get('location')).toBe(`/admin/clients/${row!.id}?saved=1`)
  })
  it('refuses a second client with the same phone or address', async () => {
    await newClient()
    expect((await post('/admin/clients', { name: 'אחרת', phone: '+972501112222' }, owner)).status).toBe(400)
    expect((await post('/admin/clients', { name: 'אחרת', phone: '0523334444', email: 'NOA@x.com' }, owner)).status).toBe(400)
    expect((await post('/admin/clients', { name: '', phone: '0523334444' }, owner)).status).toBe(400)
  })
})

describe("the client's own page", () => {
  it('shows past treatments with a way to book again, and never the private note', async () => {
    const c = await newClient()
    const id = await visit(c.id, -3, 'done')
    await visit(c.id, -2, 'cancelled', 999)
    await env.DB.prepare("UPDATE appointments SET note = 'SECRET' WHERE id = ?").bind(id).run()
    const html = await text('/account', await signIn('noa@x.com'))
    expect(html).toContain('הטיפולים הקודמים שלך')
    expect(html).toContain('240 ₪')
    expect(html).toContain('href="/book/3"')
    expect(html).not.toContain('999 ₪')
    expect(html).not.toContain('SECRET')
  })
})

describe('the client list and card', () => {
  it('searches as she types, with no buttons for searching or importing, and shows the email', async () => {
    const { id } = await createClient(env.DB, { name: 'שירה גל', phone: '0503334444', email: 'shira.gal@x.com' })
    const owner = await signIn('owner@example.com')
    const list = await (await get('/admin/clients', owner)).text()
    expect(list).toContain('src="/search.js"')
    expect(list).toContain('id="results"')
    expect(list).not.toContain('>חיפוש</button>')
    expect(list).not.toContain('/admin/clients/import')
    expect(list).toContain('shira.gal@x.com')
    expect(list).toContain('0503334444')
    const card = await (await get(`/admin/clients/${id}`, owner)).text()
    expect(card).toContain('<bdi>shira.gal@x.com</bdi>')
    expect(card).toContain('<bdi>0503334444</bdi>')
  })
})
