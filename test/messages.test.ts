import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { upsertClientByEmail } from '../src/db/clients'
import { app } from '../src/index'
import { get, mails, ORIGIN, post, signIn, wipe } from './helpers'

let owner: string
let ids: Record<string, number>

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  await env.DB.exec('DELETE FROM outbox')
  ids = {}
  for (const [email, name, optIn] of [['a@x.com', 'אנה', true], ['b@x.com', 'בר', false], ['c@x.com', 'גל', true]] as const) {
    ids[name] = (await upsertClientByEmail(env.DB, { email, name, phone: '0501234567', optIn })).id
  }
})

const send = (fields: [string, string][]) =>
  app.request(
    '/admin/messages',
    {
      method: 'POST',
      headers: { origin: ORIGIN, cookie: owner, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    },
    env,
  )
const page = async (query = '') => (await get(`/admin/messages${query}`, owner)).text()

describe('writing a message', () => {
  it('sends to all only those who agreed', async () => {
    await send([['to', 'all'], ['subject', 's'], ['body', 'b']])
    expect((await mails()).map((m) => m.to_email)).toEqual(['a@x.com', 'c@x.com'])
    expect(await page()).toContain('כל הלקוחות (2)')
  })
  it('offers all clients or ticked ones', async () => {
    const html = await page()
    for (const id of Object.values(ids)) expect(html).toContain(`name="client" value="${id}"`)
    expect(html).not.toContain('{{')
  })
  it('arrives with the client already ticked from her card', async () => {
    const html = await page(`?client=${ids['בר']}`)
    expect(html).toContain(`name="client" value="${ids['בר']}" checked=""`)
    expect(html).toContain('value="picked" checked=""')
  })
  it('sends to the ticked ones only, greeting each by name', async () => {
    await send([['to', 'picked'], ['client', String(ids['אנה'])], ['client', String(ids['בר'])], ['greet', 'on'], ['subject', 's'], ['body', 'נתראה']])
    const sent = await mails()
    expect(sent.map((m) => m.to_email)).toEqual(['a@x.com', 'b@x.com'])
    expect(sent[0]!.body.startsWith('היי אנה,\n\nנתראה')).toBe(true)
    expect(sent[1]!.body).toContain('/unsubscribe/')
  })
  it('writes to a single client with no unsubscribe line, and no greeting when unticked', async () => {
    await send([['to', 'picked'], ['client', String(ids['בר'])], ['subject', 's'], ['body', 'b {שם}']])
    expect((await mails()).map((m) => [m.priority, m.body])).toEqual([[1, 'b בר']])
  })
  it('leaves whoever unsubscribed out of a group, though a personal note still reaches them', async () => {
    const token = (await env.DB.prepare('SELECT unsub_token FROM clients WHERE id = ?').bind(ids['בר']).first<string>('unsub_token'))!
    await post(`/unsubscribe/${token}`, {})
    await send([['to', 'picked'], ['client', String(ids['אנה'])], ['client', String(ids['בר'])], ['subject', 's'], ['body', 'b']])
    expect((await mails()).map((m) => m.to_email)).toEqual(['a@x.com'])
    await env.DB.exec('DELETE FROM outbox')
    await send([['to', 'picked'], ['client', String(ids['בר'])], ['subject', 's'], ['body', 'b']])
    expect((await mails()).map((m) => m.to_email)).toEqual(['b@x.com'])
  })
  it('asks for someone to be ticked', async () => {
    expect((await send([['to', 'picked'], ['subject', 's'], ['body', 'b']])).status).toBe(400)
    expect(await mails()).toHaveLength(0)
  })
  it('keeps the automatic texts in Hebrew words, not codes', async () => {
    await post('/admin/messages/template', { key: 'booked', subject: 'חדש', body: 'היי {שם}, {מועד}' }, owner)
    const saved = await env.DB.prepare(`SELECT body FROM templates WHERE key = 'booked'`).first<{ body: string }>()
    expect(saved!.body).toBe('היי {{name}}, {{when}}')
    expect(await page()).toContain('היי {שם}, {מועד}')
  })
})
