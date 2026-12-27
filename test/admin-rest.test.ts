import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { book } from '../src/db/appointments'
import { createClient, getClientByEmail, upsertClientByEmail } from '../src/db/clients'
import { getSettings } from '../src/db/schedule'
import { getTreatment } from '../src/db/treatments'
import { parseClientsCsv } from '../src/lib/csv'
import { waLink } from '../src/lib/text'
import { get, mails, post, signIn, wipe } from './helpers'

let owner: string
beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  await env.DB.exec('DELETE FROM outbox')
})
const clients = async () => (await env.DB.prepare('SELECT * FROM clients ORDER BY id').all<Record<string, any>>()).results

describe('helpers', () => {
  it('builds a WhatsApp link from a local number', () => {
    expect(waLink('054-671 4655', 'היי')).toBe(`https://wa.me/972546714655?text=${encodeURIComponent('היי')}`)
    expect(waLink('+972 54-671-4655', 'a')).toBe('https://wa.me/972546714655?text=a')
  })
  it('reads a Wix export with a BOM, quoted commas and consent', () => {
    const csv = '\uFEFF"First Name","Last Name","Email 1","Phone 1","Email subscriber status"\r\n"Dana","Cohen, B","A@X.com","\'+972 50-1234567","Subscribed"\r\nNoa,,,0523333333,Unsubscribed\r\n'
    expect(parseClientsCsv(csv)).toEqual([
      { name: 'Dana Cohen, B', email: 'a@x.com', phone: '+972 50-1234567', optIn: true },
      { name: 'Noa', email: '', phone: '0523333333', optIn: false },
    ])
  })
  it('rejects a file without recognisable columns', () => {
    expect(parseClientsCsv('foo,bar\n1,2')).toEqual([])
  })
})

describe('clients', () => {
  const csv = 'Name,Email,Phone\nDana,a@x.com,0501111111\nNoa,,052-2222222\nDana again,A@x.com,0509999999\n'
  it('imports once, matching by email and then phone', async () => {
    await createClient(env.DB, { name: 'Existing', phone: '0522222222' })
    await post('/admin/clients/import', { csv }, owner)
    await post('/admin/clients/import', { csv }, owner)
    expect((await clients()).map((c) => c.name)).toEqual(['Existing', 'Dana'])
    expect((await clients())[1]!.marketing_opt_in).toBe(0)
  })
  it('searches, shows and edits a client', async () => {
    const c = await upsertClientByEmail(env.DB, { email: 'a@x.com', name: 'דנה', phone: '0501111111' })
    expect(await (await get('/admin/clients?q=0501111', owner)).text()).toContain('דנה')
    await post(`/admin/clients/${c.id}`, { name: 'דנה ל', phone: '0501111111', email: 'a@x.com', notes: 'מעדיפה בוקר', optin: 'on' }, owner)
    expect((await clients())[0]).toMatchObject({ name: 'דנה ל', notes: 'מעדיפה בוקר', marketing_opt_in: 1 })
  })
  it('does not let two clients share an address', async () => {
    await upsertClientByEmail(env.DB, { email: 'a@x.com', name: 'A', phone: '0501111111' })
    const b = await upsertClientByEmail(env.DB, { email: 'b@x.com', name: 'B', phone: '0502222222' })
    expect((await post(`/admin/clients/${b.id}`, { name: 'B', phone: '0502222222', email: 'A@x.com' }, owner)).status).toBe(400)
  })
  it('deletes a client and their records on request', async () => {
    const c = await upsertClientByEmail(env.DB, { email: 'a@x.com', name: 'A', phone: '0501111111' })
    await book(env.DB, { clientId: c.id, treatment: (await getTreatment(env.DB, 3))!, startMs: Date.now() + 86_400_000, gapMin: 0 })
    await post(`/admin/clients/${c.id}/delete`, {}, owner)
    expect(await clients()).toEqual([])
  })
})

describe('messages', () => {
  it('writes to all clients, each with their own way out, and not again to whoever left', async () => {
    await upsertClientByEmail(env.DB, { email: 'yes1@x.com', name: 'א', phone: '1', optIn: true })
    await upsertClientByEmail(env.DB, { email: 'yes2@x.com', name: 'ב', phone: '2', optIn: true })
    await upsertClientByEmail(env.DB, { email: 'no@x.com', name: 'ג', phone: '3' })
    await post('/admin/messages', { to: 'all', subject: 'מבצע', body: 'שלום {{name}}' }, owner)
    const sent = await mails('priority = 2')
    expect(sent.map((m) => m.to_email)).toEqual(['yes1@x.com', 'yes2@x.com', 'no@x.com'])
    expect(sent[0]!.body).toContain('שלום א')
    const links = sent.map((m) => m.body.match(/\/unsubscribe\/[0-9a-f]+/)![0])
    expect(new Set(links).size).toBe(3)
    expect((await post(links[0]!, {})).status).toBe(200)
    expect((await getClientByEmail(env.DB, 'yes1@x.com'))!.marketing_opt_in).toBe(0)
    expect((await getClientByEmail(env.DB, 'yes2@x.com'))!.marketing_opt_in).toBe(1)
    await env.DB.exec('DELETE FROM outbox')
    await post('/admin/messages', { to: 'all', subject: 'שוב', body: 'b' }, owner)
    expect((await mails()).map((m) => m.to_email)).toEqual(['yes2@x.com', 'no@x.com'])
  })
  it('writes to one client without needing consent', async () => {
    const c = await upsertClientByEmail(env.DB, { email: 'no@x.com', name: 'ג', phone: '3' })
    await post('/admin/messages', { to: 'picked', client: String(c.id), subject: 's', body: 'b' }, owner)
    expect((await mails()).map((m) => [m.to_email, m.priority])).toEqual([['no@x.com', 1]])
  })
  it('saves and restores an automatic text', async () => {
    await post('/admin/messages/template', { key: 'booked', subject: 'חדש', body: 'טקסט {{name}}' }, owner)
    expect(await (await get('/admin/messages', owner)).text()).toContain('טקסט {שם}')
    await post('/admin/messages/template', { key: 'booked', reset: '1' }, owner)
    expect((await env.DB.prepare('SELECT count(*) AS n FROM templates').first<{ n: number }>())!.n).toBe(0)
  })
})

describe('system', () => {
  it('saves settings within limits', async () => {
    await post('/admin/settings', { slotStep: '30', horizonDays: '90', noticeHours: '2', gapMin: '10' }, owner)
    expect(await getSettings(env.DB)).toEqual({ slotStep: 30, horizonDays: 90, noticeHours: 2, gapMin: 10 })
    expect((await post('/admin/settings', { slotStep: '0', horizonDays: '90', noticeHours: '2', gapMin: '10' }, owner)).status).toBe(400)
    await post('/admin/settings', { slotStep: '15', horizonDays: '60', noticeHours: '12', gapMin: '0' }, owner)
  })
  it('gives the owner a backup without sign-in data', async () => {
    await createClient(env.DB, { name: 'Dana', phone: '1' })
    expect((await get('/admin/backup')).status).toBe(302)
    const res = await get('/admin/backup', owner)
    expect(res.headers.get('content-disposition')).toContain('attachment')
    const data = (await res.json()) as Record<string, unknown[]>
    expect(Object.keys(data).sort()).toEqual(['appointments', 'clients', 'overrides', 'settings', 'templates', 'treatments', 'waitlist', 'weekly_hours'])
    expect(data.clients).toHaveLength(1)
  })
  it('serves the phone calendar only at its private address', async () => {
    const c = await createClient(env.DB, { name: 'Dana, B', phone: '1' })
    await book(env.DB, { clientId: c.id, treatment: (await getTreatment(env.DB, 3))!, startMs: Date.now() + 86_400_000, gapMin: 0 })
    const settings = await (await get('/admin/settings', owner)).text()
    const path = settings.match(/\/calendar\/[0-9a-f]+\.ics/)![0]
    const ics = await (await get(path)).text()
    expect(ics).toContain('BEGIN:VEVENT')
    expect(ics).toContain('Dana\\, B')
    expect((await get('/calendar/0000.ics')).status).toBe(404)
  })
  it('lists the waiting list', async () => {
    const c = await createClient(env.DB, { name: 'ממתינה', phone: '0501111111' })
    await env.DB.prepare("INSERT INTO waitlist (client_id, treatment_id, date, created_at) VALUES (?, 3, '2099-01-01', 0)").bind(c.id).run()
    expect(await (await get('/admin/waitlist', owner)).text()).toContain('ממתינה')
  })
})
