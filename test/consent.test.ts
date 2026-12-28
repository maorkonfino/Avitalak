import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { book } from '../src/db/appointments'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal, toUtc } from '../src/lib/time'
import { notify, queueReminders } from '../src/mail/jobs'
import { getClientByEmail, upsertClientByEmail } from '../src/db/clients'
import { get, post, signIn, wipe } from './helpers'

const client = () => getClientByEmail(env.DB, 'dana@x.com')
const QUESTION = 'רוצה לקבל עדכונים ומבצעים'
let cookie: string

beforeEach(async () => {
  await wipe()
  Object.assign(env, { TEXTME_USERNAME: 'avital', TEXTME_TOKEN: 'token-1' })
  await upsertClientByEmail(env.DB, { email: 'dana@x.com', name: 'דנה לוי', phone: '0501234567' })
  cookie = await signIn('dana@x.com')
})
const area = async () => (await get('/account', cookie)).text()

describe('asking a signed-in client about promotions', () => {
  it('asks in their area, naming both ways, and records a yes with its time', async () => {
    const html = await area()
    expect(html).toContain(QUESTION)
    expect(html).toContain('במייל וב-SMS')
    await post('/account/updates', { answer: 'yes' }, cookie)
    const saved = (await client())!
    expect(saved).toMatchObject({ marketing_opt_in: 1, sms_opt_in: 1, unsubscribed: 0 })
    expect(saved.consent_ms).toBeGreaterThan(0)
    expect(await area()).not.toContain(QUESTION)
    const owner = await signIn('owner@example.com')
    expect(await (await get(`/admin/clients/${saved.id}`, owner)).text()).toContain('ענתה על קבלת מבצעים')
  })

  it('takes a no and does not ask again', async () => {
    await post('/account/updates', { answer: 'no' }, cookie)
    expect(await client()).toMatchObject({ marketing_opt_in: 0, sms_opt_in: 0 })
    expect(await area()).not.toContain(QUESTION)
  })

  it('a no keeps them out of group messages only, not out of what is about their appointment', async () => {
    await post('/account/updates', { answer: 'no' }, cookie)
    const id = (await client())!.id
    const owner = await signIn('owner@example.com')
    const other = (await upsertClientByEmail(env.DB, { email: 'mia@x.com', name: 'מיה כהן', phone: '0502222222' })).id
    const group = [['to', 'picked'], ['client', String(id)], ['client', String(other)], ['subject', 'מבצע'], ['body', 'הנחה']]
    await post('/admin/messages', group as unknown as Record<string, string>, owner)
    const sentTo = async () => (await env.DB.prepare("SELECT to_email FROM outbox WHERE to_email LIKE '%@x.com' AND priority = 2").all<{ to_email: string }>()).results.map((r) => r.to_email)
    expect(await sentTo()).toEqual(['mia@x.com'])

    const t = (await getTreatment(env.DB, 3))!
    const day = addDays(toLocal(Date.now()).date, 3)
    const [date, slots] = [...(await openSlots(env.DB, t, day, addDays(day, 14), Date.now()))][0]!
    const appt = await book(env.DB, { clientId: id, treatment: t, startMs: slots[0]!, gapMin: 0, maxUpcoming: 4 })
    await notify(env, 'booked', appt!, false)
    await env.DB.prepare('UPDATE appointments SET updated_at = 0').run()
    await queueReminders(env, toUtc(addDays(date, -1), 12 * 60))
    for (const table of ['outbox WHERE to_email', "sms WHERE phone"]) {
      const who = table.startsWith('sms') ? '0501234567' : 'dana@x.com'
      const n = await env.DB.prepare(`SELECT count(*) AS n FROM ${table} = ? AND priority = 1`).bind(who).first<number>('n')
      expect(n).toBe(2)
    }
  })

  it('agrees to email only while SMS is off', async () => {
    Object.assign(env, { TEXTME_TOKEN: '' })
    expect(await area()).not.toContain('וב-SMS')
    await post('/account/updates', { answer: 'yes' }, cookie)
    expect(await client()).toMatchObject({ marketing_opt_in: 1, sms_opt_in: 0 })
  })

  it('does not ask someone who agreed while booking, whose time is kept', async () => {
    await upsertClientByEmail(env.DB, { email: 'dana@x.com', name: 'דנה לוי', phone: '0501234567', optIn: true }, true)
    expect((await client())!.consent_ms).toBeGreaterThan(0)
    expect(await area()).not.toContain(QUESTION)
  })
})
