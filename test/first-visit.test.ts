import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { book, forClient } from '../src/db/appointments'
import { createClient, getClientByEmail } from '../src/db/clients'
import { openSlots } from '../src/db/open'
import { getTreatment, type Treatment } from '../src/db/treatments'
import { addDays, toLocal, toUtc } from '../src/lib/time'
import { codeFor, get, post, signIn, wipe, whileFull } from './helpers'

const MINUTE = 60_000
const QUESTION = 'זו הפעם הראשונה שלך'
let treatment: Treatment
let date: string
let slots: number[]

beforeEach(async () => {
  await wipe()
  await env.DB.exec("UPDATE categories SET first_visit_min = 30 WHERE key = 'brows'")
  treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  const longer = { ...treatment, duration_min: treatment.duration_min + 30 }
  ;[date, slots] = [...(await openSlots(env.DB, longer, from, addDays(from, 14), Date.now()))][0]!
})
afterEach(() => env.DB.exec('UPDATE categories SET first_visit_min = 0'))

const details = (start: number, extra: Record<string, string> = {}) => ({
  start: String(start), first_name: 'דנה', last_name: 'לוי', phone: '050-1234567', email: 'dana@x.com', policy: 'on', ...extra,
})
const page = async (path: string, cookie = '') => (await get(path, cookie)).text()
const offered = (html: string) => [...html.matchAll(/name="start" value="(\d+)"/g)].map((m) => Number(m[1]))
const booked = async (email = 'dana@x.com') => {
  const client = await getClientByEmail(env.DB, email)
  const list = client ? await forClient(env.DB, client.id) : []
  return list.map((a) => (a.end_ms - a.start_ms) / MINUTE)
}

describe('the first visit to a category takes longer', () => {
  it('asks before showing times, and offers only times with room for the answer', async () => {
    const cookie = await signIn('dana@x.com')
    const asked = await page('/book/3', cookie)
    expect(asked).toContain(QUESTION)
    expect(offered(asked)).toEqual([])
    const first = await page(`/book/3?date=${date}&first=1`, cookie)
    expect(first).toContain('name="first" value="1"')
    expect(first).toContain('&amp;first=1')
    const again = await page(`/book/3?date=${date}&first=0`, cookie)
    expect(offered(again).at(-1)!).toBeGreaterThan(offered(first).at(-1)!)
  })

  it.each([['1', 30], ['0', 0]])('books with answer %s, through the emailed code', async (answer, extra) => {
    const sent = await post('/book/3/details', details(slots[0]!, { first: answer }))
    expect(await sent.text()).toContain(`name="first" value="${answer}"`)
    await post('/book/3/confirm', { ...details(slots[0]!, { first: answer }), code: await codeFor('dana@x.com') })
    expect(await booked()).toEqual([treatment.duration_min + extra])
  })

  it('books nothing without an answer', async () => {
    const cookie = await signIn('dana@x.com')
    const res = await post('/book/3/details', details(slots[0]!), cookie)
    expect(await res.text()).toContain(QUESTION)
    expect(await booked()).toEqual([])
  })

  it('does not ask, or add time, once the site has a visit of theirs in the category', async () => {
    const cookie = await signIn('dana@x.com')
    const client = await createClient(env.DB, { name: 'דנה', phone: '0501234567', email: 'dana@x.com' })
    await book(env.DB, { clientId: client.id, treatment, startMs: toUtc('2026-01-05', 600) })
    expect(await page('/book/3', cookie)).not.toContain(QUESTION)
    await post('/book/3/details', details(slots[0]!, { first: '1' }), cookie)
    expect((await booked()).sort()).toEqual([treatment.duration_min, treatment.duration_min])
  })

  it('leaves other categories alone', async () => {
    await env.DB.exec('UPDATE categories SET first_visit_min = 0')
    expect(await page('/book/3', await signIn('dana@x.com'))).not.toContain(QUESTION)
  })

  it('is a tick box when she books for someone', async () => {
    const owner = await signIn('owner@example.com')
    expect(await page('/admin/appointments/new', owner)).toContain('name="firstVisit"')
    const { date: d, minutes } = toLocal(slots[0]!)
    const time = `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
    await post('/admin/appointments', { treatment: '3', date: d, time, name: 'דנה', phone: '0501234567', email: 'dana@x.com', firstVisit: 'on' }, owner)
    expect(await booked()).toEqual([treatment.duration_min + 30])
  })

  it('is kept on the waiting list', async () => {
    const cookie = await signIn('dana@x.com')
    await whileFull(() => post('/waitlist', { treatment: '3', date, first: '1', first_name: 'דנה', last_name: 'לוי', phone: '050-1234567' }, cookie))
    const id = await env.DB.prepare('SELECT id FROM waitlist WHERE first_visit = 1').first<number>('id')
    const owner = await signIn('owner@example.com')
    await post(`/admin/waitlist/${id}/book`, { start: String(slots[0]) }, owner)
    expect(await booked()).toEqual([treatment.duration_min + 30])
  })
})
