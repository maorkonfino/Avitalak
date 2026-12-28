import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createClient } from '../src/db/clients'
import { flushSms, queueSms } from '../src/mail/sms'
import { get, signIn, wipe } from './helpers'

let asked: any[]
let down: boolean
let owner: string

beforeEach(async () => {
  await wipe()
  Object.assign(env, { TEXTME_USERNAME: 'avital', TEXTME_TOKEN: 'token-1' })
  asked = []
  down = false
  let shipment = 0
  vi.stubGlobal('fetch', async (_: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    asked.push(body)
    if (down) return Response.json({ status: 3, message: 'bad token' })
    if (body.balance) return Response.json({ status: 0, balance: '1487' })
    if (body.dlrByDate) return Response.json({ status: 0, transactions: [
      { shipment_id: 'S1', status: '102', message_he: 'הגיע ליעד' },
      { shipment_id: 'S2', status: '7', message_he: 'המכשיר כבוי' },
    ] })
    return Response.json({ status: 0, shipment_id: `S${++shipment}` })
  })
  owner = await signIn('owner@example.com')
})

const report = async () => (await get('/admin/messages/sms', owner)).text()
const main = async () => (await get('/admin/messages', owner)).text()

describe('SMS on the messages page', () => {
  it('shows only the credit left and a way to the sent messages', async () => {
    await queueSms(env, [{ phone: '0501111111', body: 'תוכן-ייחודי' }])
    const html = await main()
    expect(html).toContain('1487')
    expect(html).toContain('href="/admin/messages/sms"')
    expect(html).not.toContain('תוכן-ייחודי')
    expect(html).not.toContain('ימים האחרונים')
    expect(asked.map((b) => Object.keys(b)[0])).toEqual(['balance'])
  })

  it('has nothing about SMS until it is set up', async () => {
    Object.assign(env, { TEXTME_TOKEN: '' })
    expect(await main()).not.toContain('/admin/messages/sms')
    expect((await get('/admin/messages/sms', owner)).status).toBe(404)
    expect(asked).toEqual([])
  })
})

describe('the page of sent SMS', () => {
  it('lists each message with who got it and whether it arrived', async () => {
    await createClient(env.DB, { name: 'נועה כהן', phone: '050-111-1111' })
    await queueSms(env, [{ phone: '0501111111', body: 'ראשונה' }, { phone: '0502222222', body: 'שנייה' }, { phone: '0503333333', body: 'שלישית' }])
    await flushSms(env, Date.now())
    const html = await report()
    expect(html).toMatch(/נועה כהן.*?הגיע ליעד.*?ראשונה/s)
    expect(html).toMatch(/0502222222.*?המכשיר כבוי.*?שנייה/s)
    expect(html).toMatch(/0503333333.*?נשלחה.*?שלישית/s)
    const { dlrByDate } = asked.find((b) => b.dlrByDate)
    expect(dlrByDate.from).toMatch(/^\d\d\/\d\d\/\d\d \d\d:\d\d$/)
  })

  it('shows fifty at a time', async () => {
    await queueSms(env, Array.from({ length: 60 }, (_, i) => ({ phone: '0501111111', body: `מספר ${i}.` })))
    const first = await report()
    expect(first).toContain('מספר 59.')
    expect(first).not.toContain('מספר 9.')
    expect(first).toContain('href="/admin/messages/sms?page=2"')
    const second = await (await get('/admin/messages/sms?page=2', owner)).text()
    expect(second).toContain('מספר 9.')
    expect(second).not.toContain('page=3')
  })

  it('still lists the messages when TextMe cannot be read', async () => {
    await queueSms(env, [{ phone: '0501111111', body: 'ממתינה' }])
    down = true
    const html = await report()
    expect(html).toContain('bad token')
    expect(html).toContain('ממתינה')
  })
})
