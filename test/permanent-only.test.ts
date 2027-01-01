import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { createClient, getClient } from '../src/db/clients'
import { addDays, toLocal } from '../src/lib/time'
import { onFreed } from '../src/mail/jobs'
import { get, mails, post, signIn, wipe } from './helpers'

let id: number
let client: number

beforeEach(async () => {
  await wipe()
  await env.DB.exec("UPDATE treatments SET permanent_only = 1 WHERE category = 'nails'")
  ;({ id } = (await env.DB.prepare("SELECT id FROM treatments WHERE category = 'nails' AND active = 1 LIMIT 1").first<{ id: number }>())!)
  client = (await createClient(env.DB, { name: 'דנה', phone: '0501234567', email: 'dana@x.com' })).id
})
afterEach(() => env.DB.exec('UPDATE treatments SET permanent_only = 0'))

const regular = () => env.DB.prepare('UPDATE clients SET permanent = 1 WHERE id = ?').bind(client).run()
const home = async (cookie = '') => (await get('/', cookie)).text()

describe('a treatment kept for regulars', () => {
  it('is not shown to a visitor or to a client who is not marked', async () => {
    expect(await home()).not.toContain(`href="/book/${id}"`)
    const cookie = await signIn('dana@x.com')
    expect(await home(cookie)).not.toContain(`href="/book/${id}"`)
    expect(await home(cookie)).not.toContain('id="cat-nails"')
    expect((await get(`/book/${id}`, cookie)).status).toBe(404)
    expect((await get(`/book/${id}/details?start=1`, cookie)).status).toBe(404)
    expect((await post('/waitlist', { treatment: String(id), date: addDays(toLocal(Date.now()).date, 3) }, cookie)).status).toBe(404)
  })

  it('asks a visitor who followed a link to sign in, and books nothing for them', async () => {
    const res = await get(`/book/${id}`)
    expect(res.headers.get('location')).toBe(`/login?next=/book/${id}`)
    const sent = await post(`/book/${id}/details`, { start: '1', first_name: 'א', last_name: 'ב', phone: '0501234567', email: 'x@x.com', policy: 'on' })
    expect(sent.status).toBe(302)
    expect(await mails("priority = 0 AND to_email = 'x@x.com'")).toEqual([])
  })

  it('is shown to a marked client', async () => {
    await regular()
    const cookie = await signIn('dana@x.com')
    expect(await home(cookie)).toContain(`href="/book/${id}"`)
    expect((await get(`/book/${id}`, cookie)).status).toBe(200)
  })

  it('is ticked per treatment, in its form', async () => {
    const owner = await signIn('owner@example.com')
    const box = async () => (await (await get('/admin/treatments?id=3', owner)).text()).match(/name="permanentOnly"( checked)?/)
    const fields = { id: '3', name: 'הרמת גבות', category: 'brows', duration: '30', price: '240', sort: '3', active: 'on' }
    expect((await box())![1]).toBeUndefined()
    await post('/admin/treatments', { ...fields, permanentOnly: 'on' }, owner)
    expect((await box())![1]).toBe(' checked')
    expect(await home()).not.toContain('href="/book/3"')
    await post('/admin/treatments', fields, owner)
    expect(await home()).toContain('href="/book/3"')
  })

  it('is marked on the client page, unticked to begin with', async () => {
    const owner = await signIn('owner@example.com')
    const page = await (await get(`/admin/clients/${client}`, owner)).text()
    expect(page).toContain('לקוחה קבועה')
    expect(page).not.toMatch(/name="permanent" checked/)
    await post(`/admin/clients/${client}`, { name: 'דנה', phone: '0501234567', email: 'dana@x.com', permanent: 'on' }, owner)
    expect((await getClient(env.DB, client))!.permanent).toBe(1)
  })

  it('sends no word of a freed time to someone who is no longer marked', async () => {
    const start = Date.now() + 5 * 86_400_000
    const at = start - (start % 86_400_000) + 9 * 3_600_000
    await env.DB.prepare('INSERT INTO waitlist (client_id, treatment_id, date, created_at, date_to, part) VALUES (?1, ?2, ?3, 0, ?3, ?4)').bind(client, id, toLocal(at).date, 'any').run()
    await onFreed(env, { start_ms: at, end_ms: at + 3 * 3_600_000 })
    expect(await mails()).toEqual([])
  })
})
