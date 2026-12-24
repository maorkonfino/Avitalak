import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { book, move, setStatus } from '../src/db/appointments'
import { createClient, upsertClientByEmail } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import { toUtc } from '../src/lib/time'
import { cleanUp, queueReminders } from '../src/mail/jobs'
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
