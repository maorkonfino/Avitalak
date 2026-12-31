import { env } from 'cloudflare:test'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { pushEvents } from '../src/calendar/events'
import { book, move, setStatus } from '../src/db/appointments'
import { createClient } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import worker from '../src/index'
import { get, ORIGIN, post, signIn, wipe } from './helpers'

const EVENTS = 'https://www.googleapis.com/calendar/v3/calendars/avital%40example.com/events'
const HOUR = 3_600_000

let secrets: { GOOGLE_SERVICE_ACCOUNT: string; GOOGLE_CALENDAR_ID: string }
type Call = { method: string; url: string; body: string }
let calls: Call[]
/** What Google holds, by event id. */
let events: Map<string, { status?: string; summary: string; description: string; transparency: string; start: { dateTime: string } }>
let refuse: number | null

beforeAll(async () => {
  const keys = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const der = (await crypto.subtle.exportKey('pkcs8', keys.privateKey)) as ArrayBuffer
  const pem = `-----BEGIN PRIVATE KEY-----\n${btoa(String.fromCharCode(...new Uint8Array(der)))}\n-----END PRIVATE KEY-----\n`
  secrets = {
    GOOGLE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'site@project.iam.gserviceaccount.com', private_key: pem }),
    GOOGLE_CALENDAR_ID: 'avital@example.com',
  }
})

beforeEach(async () => {
  await wipe()
  Object.assign(env, secrets)
  calls = []
  events = new Map()
  refuse = null
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const method = init.method!
    const body = String(init.body ?? '')
    calls.push({ method, url, body })
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'token-1' })
    if (url.endsWith('/freeBusy')) return Response.json({ calendars: { 'avital@example.com': { busy: [] } } })
    if (refuse) return new Response('no', { status: refuse })
    if (method === 'POST') {
      const event = JSON.parse(body)
      if (events.has(event.id)) return new Response('duplicate', { status: 409 })
      events.set(event.id, event)
      return Response.json(event)
    }
    const id = url.slice(EVENTS.length + 1)
    if (!events.has(id)) return new Response('gone', { status: method === 'DELETE' ? 410 : 404 })
    if (method === 'DELETE') events.delete(id)
    else events.set(id, JSON.parse(body))
    return method === 'DELETE' ? new Response(null, { status: 204 }) : Response.json({})
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete env.GOOGLE_SERVICE_ACCOUNT
  delete env.GOOGLE_CALENDAR_ID
})

const soon = () => Math.ceil(Date.now() / HOUR) * HOUR + 48 * HOUR

async function appointment(startMs = soon()) {
  const client = await createClient(env.DB, { name: 'דנה', phone: '050-1234567' })
  return (await book(env.DB, { clientId: client.id, treatment: (await getTreatment(env.DB, 3))!, startMs, gapMin: 0 }))!
}
const writes = () => calls.filter((c) => c.url.startsWith(EVENTS))
/** Changes in the same millisecond as the push would look already sent. */
const tick = () => new Promise((r) => setTimeout(r, 2))

describe('appointments in her Google calendar', () => {
  it('says in the title that the second session is still to be booked, and stops saying it once it is', async () => {
    await env.DB.exec('UPDATE treatments SET follow_up_id = 2 WHERE id = 3')
    const startMs = soon()
    const id = await appointment(startMs)
    await pushEvents(env)
    expect(events.get(`avitalak${id}`)!.summary).toMatch(/^דנה · לקבוע המשך · /)

    const client = (await env.DB.prepare('SELECT client_id FROM appointments WHERE id = ?').bind(id).first<number>('client_id'))!
    await book(env.DB, { clientId: client, treatment: (await getTreatment(env.DB, 2))!, startMs: startMs + 30 * 24 * HOUR, gapMin: 0 })
    await pushEvents(env)
    expect(events.get(`avitalak${id}`)!.summary).not.toContain('לקבוע המשך')
    await env.DB.exec('UPDATE treatments SET follow_up_id = NULL')
  })

  it('writes a new appointment once, as free time so it is not read back as busy', async () => {
    const startMs = soon()
    const id = await appointment(startMs)
    await pushEvents(env)
    await pushEvents(env)
    expect(writes()).toHaveLength(1)
    const event = events.get(`avitalak${id}`)!
    expect(event.summary).toContain('דנה')
    expect(event.description).toBe('050-1234567')
    expect(event.transparency).toBe('transparent')
    expect(Date.parse(event.start.dateTime)).toBe(startMs)
    const claims = new URLSearchParams(calls[0]!.body).get('assertion')!.split('.')[1]!
    expect(atob(claims.replace(/-/g, '+').replace(/_/g, '/'))).toContain('auth/calendar.events')
  })

  it('moves the event with the appointment', async () => {
    const id = await appointment()
    await pushEvents(env)
    await tick()
    await move(env.DB, id, soon() + 24 * HOUR, 0)
    await pushEvents(env)
    expect(events.size).toBe(1)
    expect(Date.parse(events.get(`avitalak${id}`)!.start.dateTime)).toBe(soon() + 24 * HOUR)
  })

  it('removes the event when the appointment is cancelled', async () => {
    const id = await appointment()
    await pushEvents(env)
    await tick()
    await setStatus(env.DB, id, 'cancelled')
    await pushEvents(env)
    expect(events.size).toBe(0)
  })

  it('does not call Google for one cancelled before it was ever written', async () => {
    await setStatus(env.DB, await appointment(), 'cancelled')
    await pushEvents(env)
    expect(calls).toHaveLength(0)
  })

  it('leaves old appointments alone', async () => {
    await appointment(Date.now() - 40 * 24 * HOUR)
    await pushEvents(env)
    expect(calls).toHaveLength(0)
  })

  it('sends at most 10 a run', async () => {
    for (let i = 0; i < 12; i++) await appointment(soon() + i * 24 * HOUR)
    await pushEvents(env)
    expect(events.size).toBe(10)
    await pushEvents(env)
    expect(events.size).toBe(12)
  })

  it('keeps trying after a refusal and tells her in settings', async () => {
    const owner = await signIn('owner@example.com')
    const id = await appointment()
    refuse = 403
    await pushEvents(env)
    expect(await (await get('/admin/settings', owner)).text()).toContain('התורים לא נכתבים ליומן')
    refuse = null
    await pushEvents(env)
    expect(events.has(`avitalak${id}`)).toBe(true)
    expect(await (await get('/admin/settings', owner)).text()).not.toContain('התורים לא נכתבים ליומן')
  })

  const remove = async (owner: string) => {
    const client = (await env.DB.prepare('SELECT client_id AS id FROM appointments').first<{ id: number }>())!
    await post(`/admin/clients/${client.id}/delete`, {}, owner)
  }

  it('removes her events when a client is deleted, retrying if Google refuses', async () => {
    const owner = await signIn('owner@example.com')
    await appointment()
    await pushEvents(env)
    await remove(owner)
    refuse = 500
    await pushEvents(env)
    expect(events.size).toBe(1)
    refuse = null
    await pushEvents(env)
    expect(events.size).toBe(0)
  })

  it('does not remove a newer appointment that took over the deleted number', async () => {
    const owner = await signIn('owner@example.com')
    await appointment()
    await pushEvents(env)
    await remove(owner)
    const id = await appointment()
    await pushEvents(env)
    await pushEvents(env)
    expect(events.get(`avitalak${id}`)?.status).toBe('confirmed')
  })

  it('says in the privacy text that appointments are kept in Google Calendar', async () => {
    expect(await (await get('/policies')).text()).toContain('יומן Google')
  })

  it('does nothing while not connected', async () => {
    delete env.GOOGLE_CALENDAR_ID
    await appointment()
    await pushEvents(env)
    expect(calls).toHaveLength(0)
  })

  it('is done by the timed job', async () => {
    await appointment()
    await worker.scheduled({ scheduledTime: Date.now() } as ScheduledController, env)
    expect(events.size).toBe(1)
  })

  it('is done right after a change, without waiting for the job', async () => {
    const owner = await signIn('owner@example.com')
    const id = await appointment()
    await pushEvents(env)
    await tick()
    const waiting: Promise<unknown>[] = []
    const ctx = { waitUntil: (p: Promise<unknown>) => waiting.push(p), passThroughOnException() {}, props: {} }
    await worker.fetch(
      new Request(`${ORIGIN}/admin/appointments/${id}/status`, {
        method: 'POST',
        headers: { origin: ORIGIN, cookie: owner, 'content-type': 'application/x-www-form-urlencoded' },
        body: 'status=cancelled',
      }),
      env,
      ctx as unknown as ExecutionContext,
    )
    await Promise.all(waiting)
    expect(events.size).toBe(0)
  })

  it('no longer offers a separate phone calendar', async () => {
    const owner = await signIn('owner@example.com')
    expect(await (await get('/admin/settings', owner)).text()).not.toContain('.ics')
  })
})
