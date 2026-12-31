import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { book, move, setStatus } from '../src/db/appointments'
import { createClient, upsertClientByEmail } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import { toUtc } from '../src/lib/time'
import { cleanUp, notify, queueFollowUps, queueReminders, queueUnapproved } from '../src/mail/jobs'
import { getSettings } from '../src/db/schedule'
import { mails, wipe } from './helpers'

const today = (h: number, m = 0) => toUtc('2027-01-10', h * 60 + m)
const tomorrow = (h: number) => toUtc('2027-01-11', h * 60)
let clientId: number

beforeEach(async () => {
  await wipe()
  clientId = (await upsertClientByEmail(env.DB, { email: 'a@x.com', name: 'A', phone: '0501111111' })).id
})
const add = async (startMs: number, id = clientId) =>
  (await book(env.DB, { clientId: id, treatment: (await getTreatment(env.DB, 3))!, startMs, gapMin: 0 }))!

describe('reminders', () => {
  it('go out from 10:00 the day before, once', async () => {
    await add(tomorrow(9))
    await queueReminders(env, today(9, 55))
    expect(await mails()).toHaveLength(0)
    await queueReminders(env, today(10))
    await queueReminders(env, today(10, 5))
    expect(await mails()).toHaveLength(1)
  })
  it('skip cancelled appointments, other days and clients without an address', async () => {
    await setStatus(env.DB, await add(tomorrow(9)), 'cancelled')
    await add(toUtc('2027-01-12', 540))
    await add(tomorrow(11), (await createClient(env.DB, { name: 'B', phone: '1' })).id)
    await queueReminders(env, today(12))
    expect(await mails()).toHaveLength(0)
  })
  it('are sent again for a new time', async () => {
    const id = await add(tomorrow(9))
    await queueReminders(env, today(10))
    await move(env.DB, id, tomorrow(14), 0)
    await queueReminders(env, today(10, 5))
    expect(await mails()).toHaveLength(2)
  })
})

describe('the evening list of arrivals not approved', () => {
  const list = async () =>
    (await env.DB.prepare("SELECT to_email, subject, body FROM outbox WHERE dedupe_key LIKE 'unapproved:%'").all<{ to_email: string; subject: string; body: string }>()).results

  it('goes to her from 22:00, once, naming who has not approved tomorrow', async () => {
    await add(tomorrow(9))
    const approved = await add(tomorrow(11), (await createClient(env.DB, { name: 'אישרה', phone: '0502222222' })).id)
    await env.DB.prepare('UPDATE appointments SET confirmed_start = start_ms WHERE id = ?').bind(approved).run()
    await env.DB.prepare('UPDATE appointments SET updated_at = 0').run()
    await queueUnapproved(env, today(21, 55))
    expect(await list()).toEqual([])
    await queueUnapproved(env, today(22))
    await queueUnapproved(env, today(22, 5))
    const [mail, ...more] = await list()
    expect(more).toEqual([])
    expect(mail!.to_email).toBe('avital546@gmail.com')
    expect(mail!.subject).toContain('11.1')
    expect(mail!.body).toContain('09:00 · A · ')
    expect(mail!.body).toContain('0501111111')
    expect(mail!.body).not.toContain('אישרה')
    expect(mail!.body).not.toContain('לא נשלחה בקשת אישור')
  })

  it('says who was never asked, and stays quiet when everyone approved', async () => {
    await queueUnapproved(env, today(22))
    await setStatus(env.DB, await add(tomorrow(9)), 'cancelled')
    await queueUnapproved(env, today(22))
    expect(await list()).toEqual([])
    await add(tomorrow(11))
    await env.DB.prepare('UPDATE appointments SET updated_at = ?').bind(today(15)).run()
    await queueUnapproved(env, today(22))
    expect((await list())[0]!.body).toContain('לא נשלחה בקשת אישור')
  })
})

describe('the evening list of second sessions to book', () => {
  const list = async () =>
    (await env.DB.prepare("SELECT to_email, subject, body FROM outbox WHERE dedupe_key LIKE 'followup:%'").all<{ to_email: string; subject: string; body: string }>()).results

  beforeEach(() => env.DB.exec('UPDATE treatments SET follow_up_id = 2 WHERE id = 3'))
  afterEach(() => env.DB.exec('UPDATE treatments SET follow_up_id = NULL'))

  it('goes to her from 22:00, once a day, until the second is booked', async () => {
    await add(today(9))
    await queueFollowUps(env, today(21, 55))
    expect(await list()).toEqual([])
    await queueFollowUps(env, today(22))
    await queueFollowUps(env, today(22, 5))
    const [mail, ...more] = await list()
    expect(more).toEqual([])
    expect(mail!.to_email).toBe('avital546@gmail.com')
    expect(mail!.body).toContain('A · 0501111111')
    expect(mail!.body).toContain('10.01.2027')
    await queueFollowUps(env, tomorrow(22))
    expect(await list()).toHaveLength(2)
    await book(env.DB, { clientId, treatment: (await getTreatment(env.DB, 2))!, startMs: toUtc('2027-02-14', 600), gapMin: 0 })
    await queueFollowUps(env, toUtc('2027-01-12', 22 * 60))
    expect(await list()).toHaveLength(2)
  })

  it('waits until the first has happened', async () => {
    await add(tomorrow(8))
    await queueFollowUps(env, today(22))
    expect(await list()).toEqual([])
  })
})

describe('clean-up', () => {
  it('drops old codes and sessions and keeps what the limits still need', async () => {
    const now = today(12)
    const code = 'INSERT INTO codes (email, code_hash, expires_ms, created_ms, ip) VALUES (?, ?, 0, ?, ?)'
    await env.DB.prepare(code).bind('old@x.com', 'h', now - 25 * 3_600_000, 'i').run()
    await env.DB.prepare(code).bind('new@x.com', 'h', now - 3_600_000, 'i').run()
    await env.DB.prepare('INSERT INTO sessions (token_hash, email, expires_ms) VALUES (?, ?, ?)').bind('t', 'a@x.com', now - 1).run()
    await cleanUp(env, now)
    expect((await env.DB.prepare('SELECT email FROM codes').all()).results).toEqual([{ email: 'new@x.com' }])
    expect((await env.DB.prepare('SELECT count(*) AS n FROM sessions').first<{ n: number }>())!.n).toBe(0)
  })
})

describe('one email per event', () => {
  it('sends no reminder on the day the appointment was booked or moved', async () => {
    const id = await add(tomorrow(15))
    await env.DB.prepare('UPDATE appointments SET updated_at = ? WHERE id = ?').bind(today(9), id).run()
    await queueReminders(env, today(14))
    expect(await mails()).toHaveLength(0)
  })

  it('does not send the manager notice to the person who booked', async () => {
    const owner = (await upsertClientByEmail(env.DB, { email: 'owner@example.com', name: 'O', phone: '0502222222' })).id
    await notify(env, 'booked', await add(tomorrow(9), owner), true)
    expect((await mails(`to_email = 'owner@example.com'`)).length).toBe(1)
  })

  it('takes bookings a day ahead unless she changes it', async () => {
    expect((await getSettings(env.DB)).noticeHours).toBe(24)
  })
})
