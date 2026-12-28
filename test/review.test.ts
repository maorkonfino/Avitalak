import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { requestCode } from '../src/auth/codes'
import { between, book, forClient, setStatus } from '../src/db/appointments'
import { createClient, getClientByEmail, upsertClientByEmail } from '../src/db/clients'
import { openSlots } from '../src/db/open'
import { getTreatment, listTreatments, type Treatment } from '../src/db/treatments'
import { parseClientsCsv } from '../src/lib/csv'
import { addDays, toLocal } from '../src/lib/time'
import { onFreed } from '../src/mail/jobs'
import { enqueue, flush } from '../src/mail/outbox'
import { mails, post, signIn, wipe, whileFull } from './helpers'

const NOW = Date.UTC(2027, 0, 10, 8, 0)
let treatment: Treatment
let date: string
let slots: number[]

beforeEach(async () => {
  await wipe()
  treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  ;[date, slots] = [...(await openSlots(env.DB, treatment, from, addDays(from, 14), Date.now()))][0]!
})
afterEach(() => vi.unstubAllGlobals())

const codes = async () => (await env.DB.prepare('SELECT count(*) AS n FROM codes').first<{ n: number }>())!.n
const sentToday = (n: number) =>
  env.DB.prepare(
    `INSERT INTO outbox (priority, to_email, subject, body, status, created_ms, sent_ms)
     WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ?1)
     SELECT 1, 'old@x.com', 's', 'b', 'sent', ?2, ?2 FROM r`,
  ).bind(n, NOW).run()

describe('sign-in limits', () => {
  it('hold against a parallel burst', async () => {
    await Promise.all(Array.from({ length: 80 }, (_, i) => requestCode(env, `${i}@x.com`, `ip${i}`, NOW)))
    expect(await codes()).toBe(60)
    await env.DB.exec('DELETE FROM codes')
    await Promise.all(Array.from({ length: 30 }, (_, i) => requestCode(env, `p${i}@x.com`, 'one', NOW)))
    expect(await codes()).toBe(10)
  })
  it('cannot lock out the owner or existing clients', async () => {
    for (let i = 0; i < 60; i++) await requestCode(env, `${i}@x.com`, `ip${i}`, NOW)
    await createClient(env.DB, { name: 'A', phone: '1', email: 'known@x.com' })
    expect(await requestCode(env, 'owner@example.com', 'o', NOW)).toEqual({ ok: true })
    expect(await requestCode(env, 'known@x.com', 'k', NOW)).toEqual({ ok: true })
    expect(await requestCode(env, 'stranger@x.com', 's', NOW)).toEqual({ ok: false, reason: 'limit' })
  })
  it('says so when the day has no emails left', async () => {
    await sentToday(100)
    expect(await requestCode(env, 'a@x.com', 'ip', NOW)).toEqual({ ok: false, reason: 'limit' })
  })
})

describe('one client cannot fill the diary', () => {
  const tryBooking = (start: number, cookie: string) =>
    post('/book/3/details', { start: String(start), first_name: 'א', last_name: 'לוי', phone: '0501234567', policy: 'on' }, cookie)

  it('holds at most 4 upcoming appointments, even in parallel', async () => {
    const cookie = await signIn('a@x.com')
    await Promise.all(slots.filter((_, i) => i % 2 === 0).slice(0, 7).map((s) => tryBooking(s, cookie)))
    const client = (await getClientByEmail(env.DB, 'a@x.com'))!
    expect(await forClient(env.DB, client.id)).toHaveLength(4)
  })
  it('stops book-and-cancel loops from draining the email', async () => {
    const cookie = await signIn('a@x.com')
    for (let i = 0; i < 12; i++) {
      await tryBooking(slots[0]!, cookie)
      const id = (await between(env.DB, slots[0]!, slots[0]! + 1)).find((a) => a.status === 'booked')?.id
      if (id) await post(`/account/${id}/cancel`, {}, cookie)
    }
    expect((await mails(`to_email = 'a@x.com' AND priority = 1`)).length).toBeLessThanOrEqual(11)
  })
})

describe('waiting list', () => {
  it('stays within the query limit and writes each client once', async () => {
    const client = await createClient(env.DB, { name: 'W', phone: '1', email: 'w@x.com' })
    for (const t of (await listTreatments(env.DB)).slice(0, 30)) {
      await env.DB.prepare('INSERT INTO waitlist (client_id, treatment_id, date, created_at) VALUES (?, ?, ?, 0)').bind(client.id, t.id, date).run()
    }
    let queries = 0
    const counted = new Proxy(env.DB, {
      get(db, prop) {
        if (prop === 'prepare') return (sql: string) => (queries++, db.prepare(sql))
        const value = Reflect.get(db, prop)
        return typeof value === 'function' ? value.bind(db) : value
      },
    })
    await onFreed({ ...env, DB: counted }, { start_ms: slots[0]!, end_ms: slots[0]! + 60 * 60_000 })
    expect(queries).toBeLessThanOrEqual(10)
    expect(await mails()).toHaveLength(1)
  })
  it('takes at most 5 entries per client', async () => {
    const cookie = await signIn('a@x.com')
    await whileFull(async () => {
      for (let i = 0; i < 8; i++) {
        await post('/waitlist', { treatment: '3', date: addDays(date, i), first_name: 'א', last_name: 'לוי', phone: '0501234567' }, cookie)
      }
    })
    expect((await env.DB.prepare('SELECT count(*) AS n FROM waitlist').first<{ n: number }>())!.n).toBe(5)
  })
})

describe('sending', () => {
  it('does not give up on mail because the service asked to slow down', async () => {
    let calls = 0
    vi.stubGlobal('fetch', async () => (calls++, new Response('rate_limit_exceeded', { status: 429 })))
    await enqueue(env.DB, [{ to: 'a@x.com', subject: 's', body: 'b', priority: 1 }, { to: 'b@x.com', subject: 's', body: 'b', priority: 1 }])
    for (let i = 0; i < 4; i++) await flush({ ...env, RESEND_API_KEY: 'k' }, NOW + i * 300_000)
    const { results } = await env.DB.prepare('SELECT status, attempts FROM outbox').all()
    expect(results).toEqual([{ status: 'queued', attempts: 0 }, { status: 'queued', attempts: 0 }])
    expect(calls).toBe(4) // one try per run, then it backs off
  })
})

describe('marking attendance', () => {
  let owner: string
  let id: number
  const status = (s: string) => post(`/admin/appointments/${id}/status`, { status: s }, owner)
  const current = async () => (await env.DB.prepare('SELECT status FROM appointments WHERE id = ?').bind(id).first<{ status: string }>())!.status
  const add = async (startMs: number) => {
    const client = await createClient(env.DB, { name: 'N', phone: '0501111111' })
    return (await book(env.DB, { clientId: client.id, treatment, startMs, gapMin: 0 }))!
  }
  beforeEach(async () => {
    owner = await signIn('owner@example.com')
  })
  it('cannot free a future slot by mistake', async () => {
    id = await add(slots[0]!)
    await status('no_show')
    await status('done')
    expect(await current()).toBe('booked')
  })
  it('can be undone, unless the time has been taken', async () => {
    const past = Date.now() - 3 * 3_600_000
    id = await add(past)
    await status('no_show')
    expect(await current()).toBe('no_show')
    await status('booked')
    expect(await current()).toBe('booked')
    await setStatus(env.DB, id, 'no_show')
    await add(past)
    await status('booked')
    expect(await current()).toBe('no_show')
  })
})

describe('consent and import', () => {
  it('lets a signed-in client withdraw consent at booking', async () => {
    await upsertClientByEmail(env.DB, { email: 'a@x.com', name: 'א', phone: '0501234567', optIn: true })
    const cookie = await signIn('a@x.com')
    await post('/book/3/details', { start: String(slots[0]), first_name: 'א', last_name: 'לוי', phone: '0501234567', policy: 'on' }, cookie)
    expect((await getClientByEmail(env.DB, 'a@x.com'))!.marketing_opt_in).toBe(0)
  })
  it('keeps the last name from a Hebrew export', () => {
    expect(parseClientsCsv('שם פרטי,שם משפחה,טלפון 1\nדנה,כהן,0501234567')[0]).toMatchObject({ name: 'דנה כהן', phone: '0501234567' })
  })
})

