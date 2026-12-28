import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { enqueue, flush } from '../src/mail/outbox'
import { render } from '../src/mail/templates'

const NOW = Date.UTC(2027, 0, 10, 8, 0)
let sentTo: string[]
let failing = false
const mailEnv = () => ({ ...env, RESEND_API_KEY: 'test-key' })

beforeEach(async () => {
  await env.DB.exec('DELETE FROM outbox')
  await env.DB.exec('DELETE FROM templates')
  sentTo = []
  failing = false
  vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
    if (failing) return new Response('domain not verified', { status: 403 })
    sentTo.push(JSON.parse(init.body as string).to)
    return Response.json({ id: 'x' })
  })
})
afterEach(() => vi.unstubAllGlobals())

const mail = (to: string, priority: 0 | 1 | 2, dedupeKey?: string) => ({ to, subject: 's', body: 'b', priority, dedupeKey })
const alreadySent = (n: number) =>
  env.DB.prepare(
    `INSERT INTO outbox (priority, to_email, subject, body, status, created_ms, sent_ms)
     WITH RECURSIVE r(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM r WHERE i < ?1)
     SELECT 1, 'old@x.com', 's', 'b', 'sent', ?2, ?2 FROM r`,
  ).bind(n, NOW).run()
const statuses = async () =>
  (await env.DB.prepare(`SELECT to_email, status, error FROM outbox WHERE to_email != 'old@x.com'`).all<{ to_email: string; status: string; error: string | null }>()).results

describe('email queue', () => {
  it('sends codes and appointment mail before older bulk mail', async () => {
    await enqueue(env.DB, [mail('bulk@x.com', 2)])
    await enqueue(env.DB, [mail('appt@x.com', 1), mail('code@x.com', 0)])
    await flush(mailEnv(), NOW)
    expect(sentTo).toEqual(['code@x.com', 'appt@x.com', 'bulk@x.com'])
  })
  it('stops at 300 a day and continues the next day', async () => {
    await alreadySent(300)
    await enqueue(env.DB, [mail('a@x.com', 0)])
    expect(await flush(mailEnv(), NOW)).toBe(0)
    expect(await flush(mailEnv(), NOW + 86_400_000)).toBe(1)
  })
  it('keeps room for codes and appointments once 200 have gone', async () => {
    await alreadySent(200)
    await enqueue(env.DB, [mail('bulk@x.com', 2), mail('appt@x.com', 1)])
    await flush(mailEnv(), NOW)
    expect(sentTo).toEqual(['appt@x.com'])
  })
  it('sends at most 20 per run', async () => {
    await enqueue(env.DB, Array.from({ length: 25 }, (_, i) => mail(`${i}@x.com`, 1)))
    expect(await flush(mailEnv(), NOW)).toBe(20)
  })
  it('does not send one message twice when two runs overlap', async () => {
    await enqueue(env.DB, [mail('a@x.com', 1)])
    await Promise.all([flush(mailEnv(), NOW), flush(mailEnv(), NOW)])
    expect(sentTo).toEqual(['a@x.com'])
  })
  it('queues one message per dedupe key', async () => {
    await enqueue(env.DB, [mail('a@x.com', 1, 'k')])
    await enqueue(env.DB, [mail('a@x.com', 1, 'k')])
    expect(await statuses()).toHaveLength(1)
  })
  it('gives up after three failures and keeps the reason', async () => {
    failing = true
    await enqueue(env.DB, [mail('a@x.com', 1)])
    for (let i = 0; i < 3; i++) await flush(mailEnv(), NOW + i * 300_000)
    const [row] = await statuses()
    expect(row!.status).toBe('failed')
    expect(row!.error).toContain('domain not verified')
  })
})

describe('templates', () => {
  it('fills placeholders, and a saved template wins', async () => {
    const vars = { name: 'דנה', treatment: 'בניה', when: 'מחר', price: '355 ₪', link: 'http://x' }
    expect((await render(env.DB, 'booked', vars)).body).toContain('דנה')
    await env.DB.prepare(`INSERT INTO templates (key, subject, body) VALUES ('booked', 'שלום {{name}}', '{{treatment}}')`).run()
    expect(await render(env.DB, 'booked', vars)).toEqual({ subject: 'שלום דנה', body: 'בניה' })
  })
})
