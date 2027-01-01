import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal, toUtc } from '../src/lib/time'
import { notify, queueReminders } from '../src/mail/jobs'
import { flushSms, localMobile, queueSms } from '../src/mail/sms'
import { get, post, signIn, wipe } from './helpers'

type Sent = { auth: string; source: string; phone: string; message: string }
let sent: Sent[]
let answer: { status: number; message: string }
let owner: string
const rows = async () =>
  (await env.DB.prepare('SELECT phone, body, status FROM sms ORDER BY id').all<{ phone: string; body: string; status: string }>()).results
const book = async (email: string, phone = '050-123 4567') => {
  const treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  const [date, slots] = [...(await openSlots(env.DB, treatment, from, addDays(from, 14), Date.now()))][0]!
  await post('/admin/appointments', { treatment: '3', date, time: new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit' }).format(slots[0]!), name: 'נועה', phone, email }, owner)
  return { date, start: slots[0]! }
}

beforeEach(async () => {
  await wipe()
  Object.assign(env, { TEXTME_USERNAME: 'avital', TEXTME_TOKEN: 'token-1' })
  sent = []
  answer = { status: 0, message: 'SMS will be sent' }
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url !== 'https://my.textme.co.il/api') throw new Error(`unexpected ${url}`)
    const { sms } = JSON.parse(String(init.body))
    sent.push({ auth: new Headers(init.headers).get('authorization')!, source: sms.source, phone: sms.destinations.phone, message: sms.message })
    return Response.json(answer)
  })
  owner = await signIn('owner@example.com')
})

describe('SMS', () => {
  it('reads an Israeli mobile however it was typed, and nothing else', () => {
    expect(['050-123 4567', '+972 50 1234567', '0501234567'].map(localMobile)).toEqual(Array(3).fill('0501234567'))
    expect(['04-9999999', '12345', ''].map(localMobile)).toEqual([null, null, null])
  })

  it('goes out with the words of the email, from her number, also to someone with no email', async () => {
    await book('')
    expect(await rows()).toMatchObject([{ phone: '0501234567', status: 'queued' }])
    expect(await flushSms(env, Date.now())).toBe(1)
    expect(sent[0]).toMatchObject({ auth: 'Bearer token-1', source: '0546714655', phone: '0501234567' })
    expect(sent[0]!.message).toContain('התור שלך נקבע')
    expect((await rows())[0]!.status).toBe('sent')
  })

  it('reminds the day before, with the link that approves arrival, once', async () => {
    const { date } = await book('')
    await env.DB.exec('DELETE FROM sms')
    const eve = toUtc(addDays(date, -1), 12 * 60)
    await env.DB.prepare('UPDATE appointments SET updated_at = ?').bind(eve - 2 * 86_400_000).run()
    await queueReminders(env, eve)
    await queueReminders(env, eve)
    const all = await rows()
    expect(all).toHaveLength(1)
    expect(all[0]!.body).toMatch(/\/confirm\//)
  })

  it('stays quiet until it is set up', async () => {
    Object.assign(env, { TEXTME_TOKEN: '' })
    await book('noa@x.com')
    expect(await rows()).toEqual([])
    expect(await (await get('/admin/settings', owner)).text()).toContain('שליחת SMS עוד לא הוגדרה')
  })

  it('keeps a message waiting while the account is not ready, and says why', async () => {
    await book('')
    answer = { status: 515, message: 'Unverified source' }
    await flushSms(env, Date.now())
    expect((await rows())[0]!.status).toBe('queued')
    expect(await (await get('/admin/settings', owner)).text()).toContain('Unverified source')
  })

  it('does not send twice when a send failed, nor a day-old one late', async () => {
    await queueSms(env, [{ phone: '0501234567', body: 'א' }])
    answer = { status: 9, message: 'bad number' }
    await flushSms(env, Date.now())
    await flushSms(env, Date.now())
    expect(sent).toHaveLength(1)
    await queueSms(env, [{ phone: '0501234567', body: 'ב' }])
    await flushSms(env, Date.now() + 25 * 3_600_000)
    expect(sent).toHaveLength(1)
    expect((await rows()).map((r) => r.status)).toEqual(['failed', 'failed'])
  })

  it('sends promotions only to those who agreed to SMS, with a way out', async () => {
    await env.DB.exec("INSERT INTO clients (name, phone, email, marketing_opt_in, sms_opt_in, unsub_token, created_at) VALUES ('דנה','0501111111','d@x.com',1,0,'t1',1),('מיה','0502222222',NULL,0,1,'t2',1)")
    await post('/admin/messages', { to: 'all', subject: 'מבצע', body: 'הנחה', greet: 'on' }, owner)
    const all = await rows()
    expect(all.map((r) => r.phone)).toEqual(['0502222222'])
    expect(all[0]!.body).toContain('היי מיה')
    expect(all[0]!.body).toContain('/unsubscribe/t2')
    await post('/unsubscribe/t2', {})
    expect(await env.DB.prepare("SELECT sms_opt_in FROM clients WHERE unsub_token = 't2'").first('sms_opt_in')).toBe(0)
  })

  it('does not send again a message whose run died halfway', async () => {
    await queueSms(env, [{ phone: '0501234567', body: 'א' }])
    await env.DB.prepare("UPDATE sms SET status = 'sending', claimed_ms = ?").bind(Date.now() - 3_600_000).run()
    await flushSms(env, Date.now())
    expect(sent).toEqual([])
    expect((await rows())[0]!.status).toBe('failed')
  })

  it('holds a promotion to several picked people to the same agreement, but not a note to one', async () => {
    await env.DB.exec("INSERT INTO clients (id, name, phone, email, sms_opt_in, unsub_token, created_at) VALUES (1,'דנה','0501111111','d@x.com',0,'t1',1),(2,'מיה','0502222222',NULL,1,'t2',1)")
    await post('/admin/messages', 
      [['to', 'picked'], ['client', '1'], ['client', '2'], ['subject', 'מבצע'], ['body', 'הנחה']] as unknown as Record<string, string>, owner)
    expect((await rows()).map((r) => r.phone)).toEqual(['0502222222'])
    await post('/admin/messages', { to: 'picked', client: '1', subject: 'שלום', body: 'נתראה' }, owner)
    expect((await rows()).map((r) => r.phone)).toEqual(['0502222222', '0501111111'])
  })

  it('says when a message is too long for SMS, and lists what did not arrive', async () => {
    await env.DB.exec("INSERT INTO clients (id, name, phone, sms_opt_in, unsub_token, created_at) VALUES (1,'דנה','0501111111',1,'t1',1)")
    const res = await post('/admin/messages', { to: 'picked', client: '1', subject: 'ארוך', body: 'א'.repeat(1100) }, owner)
    expect(decodeURIComponent(res.headers.get('location')!)).toContain('ארוכה מדי ל-SMS')
    await queueSms(env, [{ phone: '0501111111', body: 'קצר' }])
    answer = { status: 9, message: 'bad number' }
    await flushSms(env, Date.now())
    expect(await (await get('/admin/messages/sms', owner)).text()).toContain('bad number')
  })

  it('goes only the way she chose, and both ways unless she chose', async () => {
    await env.DB.exec("INSERT INTO clients (id, name, phone, email, unsub_token, created_at) VALUES (1,'דנה','0501111111','d@x.com','t1',1)")
    const emails = async () => (await env.DB.prepare("SELECT count(*) AS n FROM outbox WHERE priority = 1").first<{ n: number }>())!.n
    const form = await (await get('/admin/messages', owner)).text()
    expect(form).toMatch(/name="via" value="both" checked/)
    await post('/admin/messages', { to: 'picked', client: '1', subject: 'א', body: 'בשניהם' }, owner)
    expect([await emails(), (await rows()).length]).toEqual([1, 1])
    await post('/admin/messages', { to: 'picked', client: '1', subject: 'ב', body: 'במייל', via: 'email' }, owner)
    expect([await emails(), (await rows()).length]).toEqual([2, 1])
    // An SMS has no subject, so none is needed.
    await post('/admin/messages', { to: 'picked', client: '1', subject: '', body: 'ב-SMS', via: 'sms' }, owner)
    expect([await emails(), (await rows()).length]).toEqual([2, 2])
    const long = await post('/admin/messages', { to: 'picked', client: '1', body: 'א'.repeat(1100), via: 'sms' }, owner)
    expect(long.status).toBe(400)
  })

  it('asks separately for SMS promotions while booking', async () => {
    const { start } = await book('')
    expect(await (await get(`/book/3/details?start=${start + 7 * 86_400_000}`, await signIn('dana@x.com'))).text()).toContain('name="smsOptin"')
  })
})
