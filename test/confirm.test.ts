import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { book, move, setStatus } from '../src/db/appointments'
import { createClient } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import { toLocal, toUtc, addDays } from '../src/lib/time'
import { htmlFor } from '../src/mail/html'
import { queueReminders } from '../src/mail/jobs'
import { send } from '../src/mail/resend'
import { get, mails, post, signIn, wipe } from './helpers'

let id: number
let path: string
const tomorrow = () => addDays(toLocal(Date.now()).date, 1)
const confirmed = () => env.DB.prepare('SELECT confirmed_start IS start_ms AS yes FROM appointments WHERE id = ?').bind(id).first('yes')

beforeEach(async () => {
  await wipe()
  const client = await createClient(env.DB, { name: 'דנה', phone: '0501234567', email: 'dana@x.com' })
  id = (await book(env.DB, { clientId: client.id, treatment: (await getTreatment(env.DB, 3))!, startMs: toUtc(tomorrow(), 600), gapMin: 0 }))!
  await env.DB.prepare('UPDATE appointments SET updated_at = 0 WHERE id = ?').bind(id).run()
  await queueReminders(env, toUtc(toLocal(Date.now()).date, 660))
  path = new URL((await mails())[0]!.body.match(/https?:\/\/\S+\/confirm\/\S+/)![0]).pathname
})

describe('approving arrival from the reminder', () => {
  it('asks on opening, and approves only on the button', async () => {
    const page = await (await get(path)).text()
    expect(page).toContain('מאשרת הגעה')
    expect(await confirmed()).toBe(0)
    expect((await post(path, {})).status).toBe(302)
    expect(await (await get(path)).text()).toContain('ההגעה אושרה')
    expect(await confirmed()).toBe(1)
  })

  it('refuses a made-up link', async () => {
    expect((await get(`/confirm/${id}-${'0'.repeat(32)}`)).status).toBe(404)
    await post(`/confirm/${id}-${'0'.repeat(32)}`, {})
    expect(await confirmed()).toBe(0)
  })

  it('no longer counts after the appointment moves or is cancelled', async () => {
    await move(env.DB, id, toUtc(tomorrow(), 840), 0)
    expect((await get(path)).status).toBe(404)
    await move(env.DB, id, toUtc(tomorrow(), 600), 0)
    await setStatus(env.DB, id, 'cancelled')
    expect((await get(path)).status).toBe(404)
  })

  it('shows her who approved', async () => {
    const owner = await signIn('owner@example.com')
    const detail = async () => (await get(`/admin/appointments/${id}`, owner)).text()
    const week = async () => (await get(`/admin?date=${tomorrow()}`, owner)).text()
    expect(await detail()).toContain('עדיין לא אישרה הגעה')
    expect(await week()).not.toContain('confirmed')
    await post(path, {})
    expect(await detail()).toContain('✓ אישרה הגעה')
    expect(await week()).toContain('confirmed')
  })

  it('arrives as a button, with the link also in the plain text', async () => {
    const html = htmlFor((await mails())[0]!.body)!
    expect(html).toMatch(/<a href="[^"]+\/confirm\/[^"]+"[^>]*>אישור הגעה<\/a>/)
    expect(htmlFor('שלום <b>\nבלי כפתור')).toBeUndefined()
    let body = ''
    vi.stubGlobal('fetch', async (_: string, init: RequestInit) => ((body = String(init.body)), new Response('{}')))
    await send({ ...env, RESEND_API_KEY: 'k' }, { to: 'a@x.com', subject: 's', body: (await mails())[0]!.body })
    vi.unstubAllGlobals()
    expect(JSON.parse(body)).toMatchObject({ text: expect.stringContaining('/confirm/'), html: expect.stringContaining('אישור הגעה') })
  })
})

describe('the automatic messages screen', () => {
  it('shows every message in full, with a way to edit each', async () => {
    const owner = await signIn('owner@example.com')
    const html = await (await get('/admin/messages', owner)).text()
    const cards = html.slice(html.indexOf('ההודעות האוטומטיות'))
    expect(cards).not.toContain('<details')
    expect(cards.match(/class="template"/g)).toHaveLength(6)
    expect(cards).toContain('תזכורת לתור מחר.')
    expect(cards).toContain('href="/admin/messages/template/reminder"')
    const editor = await (await get('/admin/messages/template/reminder', owner)).text()
    expect(editor).toContain('<textarea name="body"')
    expect(editor).toContain('אישור הגעה')
    expect((await get('/admin/messages/template/nope', owner)).status).toBe(404)
  })
})
