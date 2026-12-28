import { env } from 'cloudflare:test'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { syncBusy } from '../src/calendar/google'
import { openSlots } from '../src/db/open'
import { getTreatment, type Treatment } from '../src/db/treatments'
import worker from '../src/index'
import { addDays, toLocal } from '../src/lib/time'
import { codeFor, get, post, signIn, wipe } from './helpers'

const CALENDAR = 'avital@example.com'
let keys: CryptoKeyPair
let secrets: { GOOGLE_SERVICE_ACCOUNT: string; GOOGLE_CALENDAR_ID: string }
let treatment: Treatment
let date: string
let slots: number[]

type Busy = { start: number; end: number }
let busy: Busy[]
let failure: 'down' | 'unshared' | null
let calls: { url: string; body: string }[]

beforeAll(async () => {
  keys = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair
  const der = (await crypto.subtle.exportKey('pkcs8', keys.privateKey)) as ArrayBuffer
  const b64 = btoa(String.fromCharCode(...new Uint8Array(der)))
  const pem = `-----BEGIN PRIVATE KEY-----\n${b64.match(/.{1,64}/g)!.join('\n')}\n-----END PRIVATE KEY-----\n`
  secrets = {
    GOOGLE_SERVICE_ACCOUNT: JSON.stringify({ client_email: 'site@project.iam.gserviceaccount.com', private_key: pem }),
    GOOGLE_CALENDAR_ID: CALENDAR,
  }
})

beforeEach(async () => {
  await wipe()
  Object.assign(env, secrets)
  busy = []
  failure = null
  calls = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    const body = String(init.body)
    calls.push({ url, body })
    if (failure === 'down') return new Response('no', { status: 500 })
    if (url === 'https://oauth2.googleapis.com/token') return Response.json({ access_token: 'token-1' })
    const { timeMin, timeMax } = JSON.parse(body)
    const inside = busy.filter((b) => b.start < Date.parse(timeMax) && b.end > Date.parse(timeMin))
    const calendar = failure === 'unshared'
      ? { errors: [{ reason: 'notFound' }], busy: [] }
      : { busy: inside.map((b) => ({ start: new Date(b.start).toISOString(), end: new Date(b.end).toISOString() })) }
    return Response.json({ calendars: { [CALENDAR]: calendar } })
  })
  treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  const open = await openSlots(env.DB, treatment, from, addDays(from, 14), Date.now())
  ;[date, slots] = [...open][0]!
})

afterEach(() => {
  vi.unstubAllGlobals()
  delete env.GOOGLE_SERVICE_ACCOUNT
  delete env.GOOGLE_CALENDAR_ID
})

const offered = async () => (await openSlots(env.DB, treatment, date, date, Date.now())).get(date) ?? []
const meeting = (start: number): Busy => ({ start, end: start + treatment.duration_min * 60_000 })
const appointments = async () => (await env.DB.prepare('SELECT * FROM appointments').all<{ start_ms: number }>()).results

describe('her Google calendar', () => {
  it('does nothing while not connected', async () => {
    delete env.GOOGLE_CALENDAR_ID
    await syncBusy(env, Date.now())
    expect(calls).toHaveLength(0)
  })

  it('stops offering times she is busy', async () => {
    busy = [meeting(slots[0]!)]
    await syncBusy(env, Date.now())
    const now = await offered()
    expect(now).not.toContain(slots[0])
    expect(now).toContain(slots.at(-1))
  })

  it('asks only for free and busy, signed by the service account', async () => {
    await syncBusy(env, Date.now())
    const assertion = new URLSearchParams(calls[0]!.body).get('assertion')!
    const [head, claims, signature] = assertion.split('.') as [string, string, string]
    const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0))
    expect(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', keys.publicKey, bytes(signature), new TextEncoder().encode(`${head}.${claims}`))).toBe(true)
    expect(JSON.parse(new TextDecoder().decode(bytes(claims)))).toMatchObject({
      iss: 'site@project.iam.gserviceaccount.com',
      scope: 'https://www.googleapis.com/auth/calendar.freebusy',
      aud: 'https://oauth2.googleapis.com/token',
    })
    expect(calls[1]!.url).toBe('https://www.googleapis.com/calendar/v3/freeBusy')
  })

  it('frees the time once the event is removed', async () => {
    busy = [meeting(slots[0]!)]
    await syncBusy(env, Date.now())
    busy = []
    await syncBusy(env, Date.now())
    expect(await offered()).toContain(slots[0])
  })

  for (const kind of ['down', 'unshared'] as const) {
    it(`keeps the last busy times when Google is ${kind}`, async () => {
      busy = [meeting(slots[0]!)]
      await syncBusy(env, Date.now())
      failure = kind
      await syncBusy(env, Date.now())
      expect(await offered()).not.toContain(slots[0])
    })
  }

  it('covers a long booking window in several requests', async () => {
    await env.DB.prepare(`INSERT OR REPLACE INTO settings (key, value) VALUES ('horizonDays', '200')`).run()
    await syncBusy(env, Date.now())
    const windows = calls.slice(1).map((c) => JSON.parse(c.body))
    await env.DB.prepare(`UPDATE settings SET value = '60' WHERE key = 'horizonDays'`).run()
    expect(windows.length).toBeGreaterThan(1)
    for (const [i, w] of windows.entries()) {
      expect(Date.parse(w.timeMax) - Date.parse(w.timeMin)).toBeLessThanOrEqual(60 * 86_400_000)
      if (i) expect(w.timeMin).toBe(windows[i - 1].timeMax)
    }
  })

  it('is read by the timed job', async () => {
    busy = [meeting(slots[0]!)]
    await worker.scheduled({ scheduledTime: Date.now() } as ScheduledController, env)
    expect(await offered()).not.toContain(slots[0])
  })

  const details = (start: number) => ({ start: String(start), first_name: 'דנה', last_name: 'לוי', phone: '050-1234567', email: 'dana@x.com', policy: 'on' })

  it('refuses a time that filled up in her calendar a moment ago', async () => {
    await post('/book/3/details', details(slots[0]!))
    busy = [meeting(slots[0]!)]
    const res = await post('/book/3/confirm', { ...details(slots[0]!), code: await codeFor('dana@x.com') })
    expect(await res.text()).toContain('כבר לא פנויה')
    expect(await appointments()).toHaveLength(0)
    expect(await offered()).not.toContain(slots[0])
  })

  it('still books when Google cannot be reached', async () => {
    const cookie = await signIn('dana@x.com')
    failure = 'down'
    const res = await post('/book/3/details', details(slots[0]!), cookie)
    expect(res.status).toBe(302)
    expect(await appointments()).toHaveLength(1)
  })

  it('refuses to move onto a time that just filled up', async () => {
    const cookie = await signIn('dana@x.com')
    await post('/book/3/details', details(slots[0]!), cookie)
    const id = (await env.DB.prepare('SELECT id FROM appointments').first<{ id: number }>())!.id
    busy = [meeting(slots.at(-1)!)]
    const res = await post(`/account/${id}/move`, { start: String(slots.at(-1)) }, cookie)
    expect(res.headers.get('location')).toBe(`/account/${id}/move?taken=1`)
    expect((await appointments())[0]!.start_ms).toBe(slots[0])
  })

  it('lets her book by hand over her own calendar', async () => {
    busy = [meeting(slots[0]!)]
    await syncBusy(env, Date.now())
    const byHand = await openSlots(env.DB, treatment, date, date, Date.now(), { admin: true })
    expect(byHand.get(date)).toContain(slots[0])
  })

  it('shows her whether the connection works, and updates on request', async () => {
    const cookie = await signIn('owner@example.com')
    failure = 'unshared'
    await post('/admin/calendar-sync', {}, cookie)
    expect(await (await get('/admin/settings', cookie)).text()).toContain('העדכון האחרון נכשל')
    failure = null
    await post('/admin/calendar-sync', {}, cookie)
    const html = await (await get('/admin/settings', cookie)).text()
    expect(html).toContain('עודכן לאחרונה')
    expect(html).not.toContain('העדכון האחרון נכשל')
  })
})
