import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { book, forClient } from '../src/db/appointments'
import { createClient, getClientByEmail, upsertClientByEmail } from '../src/db/clients'
import { openSlots } from '../src/db/open'
import { getTreatment, type Treatment } from '../src/db/treatments'
import { addDays, toLocal, toUtc } from '../src/lib/time'
import { codeFor, get, mails, post, signIn, wipe, whileFull } from './helpers'

let treatment: Treatment
let date: string
let slots: number[]

beforeEach(async () => {
  await wipe()
  treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  const open = await openSlots(env.DB, treatment, from, addDays(from, 14), Date.now())
  ;[date, slots] = [...open][0]!
})

const details = (start: number, extra: Record<string, string> = {}) => ({
  start: String(start), first_name: 'דנה', last_name: 'לוי', phone: '050-1234567', email: 'dana@x.com', policy: 'on', ...extra,
})
const count = async () => (await env.DB.prepare(`SELECT count(*) AS n FROM appointments WHERE status='booked'`).first<{ n: number }>())!.n

async function bookAs(email: string, start: number, name = 'דנה') {
  await post('/book/3/details', details(start, { email, first_name: name }))
  const res = await post('/book/3/confirm', { ...details(start, { email, first_name: name }), code: await codeFor(email) })
  return res.headers.get('set-cookie')!.split(';')[0]!
}
const apptOf = async (email: string) => (await forClient(env.DB, (await getClientByEmail(env.DB, email))!.id))[0]!

describe('booking', () => {
  it('offers the free times of a day', async () => {
    const html = await (await get(`/book/3?date=${date}`, await signIn('dana@x.com'))).text()
    expect(html).toContain(`value="${slots[0]}"`)
  })
  it('books after the emailed code and tells both sides', async () => {
    const first = await post('/book/3/details', details(slots[0]!))
    expect(await first.text()).toContain('name="code"')
    expect(await count()).toBe(0)
    const res = await post('/book/3/confirm', { ...details(slots[0]!), code: await codeFor('dana@x.com') })
    expect(res.status).toBe(302)
    expect(await count()).toBe(1)
    // The first is the notice that a customer signed up.
    expect((await mails('priority = 1')).map((m) => m.to_email).sort()).toEqual(['avital546@gmail.com', 'dana@x.com', 'owner@example.com'])
  })
  it('books nothing on a wrong code', async () => {
    await post('/book/3/details', details(slots[0]!))
    const res = await post('/book/3/confirm', { ...details(slots[0]!), code: 'nope00' })
    expect(await res.text()).toContain('הקוד שגוי')
    expect(await count()).toBe(0)
  })
  it('tells the second person that the time has gone', async () => {
    await post('/book/3/details', details(slots[0]!))
    const code = await codeFor('dana@x.com')
    const other = await createClient(env.DB, { name: 'אחרת', phone: '052' })
    await book(env.DB, { clientId: other.id, treatment, startMs: slots[0]! })
    const res = await post('/book/3/confirm', { ...details(slots[0]!), code })
    expect(await res.text()).toContain('כבר לא פנויה')
    expect(await count()).toBe(1)
  })
  it('rejects a time that was never offered', async () => {
    const res = await post('/book/3/details', details(toUtc(date, 3 * 60)))
    expect(await res.text()).toContain('כבר לא פנויה')
    expect(await mails()).toHaveLength(0)
  })
  it.each([['policy', ''], ['first_name', ' '], ['phone', 'abc'], ['email', 'nope']])('requires a valid %s', async (field, value) => {
    const res = await post('/book/3/details', details(slots[0]!, { [field]: value }))
    expect(res.status).toBe(400)
    expect(await mails()).toHaveLength(0)
  })
  it('skips the code for a signed-in client and always books under their own address', async () => {
    const cookie = await signIn('dana@x.com')
    const res = await post('/book/3/details', details(slots[0]!, { email: 'someone@else.com' }), cookie)
    expect(res.status).toBe(302)
    expect(await getClientByEmail(env.DB, 'someone@else.com')).toBeNull()
    expect((await apptOf('dana@x.com')).start_ms).toBe(slots[0])
  })
  it('shows a name containing markup as text', async () => {
    const cookie = await bookAs('dana@x.com', slots[0]!, '<script>x</script>')
    const html = await (await get('/account', cookie)).text()
    expect(html).toContain('&lt;script&gt;')
    expect(html).not.toContain('<script>x')
  })
  it('does not redirect to another site after sign-in', async () => {
    await post('/login', { email: 'a@x.com' })
    const res = await post('/login/confirm', { email: 'a@x.com', code: await codeFor('a@x.com'), next: '//evil.example' })
    expect(res.headers.get('location')).toBe('/signup?next=%2Faccount')
  })
})

describe('my account', () => {
  it('moves and cancels own appointment', async () => {
    const cookie = await bookAs('dana@x.com', slots[0]!)
    const id = (await apptOf('dana@x.com')).id
    await post(`/account/${id}/move`, { start: String(slots.at(-1)) }, cookie)
    expect((await apptOf('dana@x.com')).start_ms).toBe(slots.at(-1))
    await post(`/account/${id}/cancel`, {}, cookie)
    expect((await apptOf('dana@x.com')).status).toBe('cancelled')
  })
  it("cannot touch someone else's appointment", async () => {
    await bookAs('dana@x.com', slots[0]!)
    const id = (await apptOf('dana@x.com')).id
    const cookie = await signIn('other@x.com')
    await upsertClientByEmail(env.DB, { email: 'other@x.com', name: 'O', phone: '0501111111' })
    expect((await post(`/account/${id}/cancel`, {}, cookie)).status).toBe(404)
    expect((await post(`/account/${id}/move`, { start: String(slots[1]) }, cookie)).status).toBe(404)
    expect((await apptOf('dana@x.com')).start_ms).toBe(slots[0])
  })
  it('refuses a late cancellation and explains why', async () => {
    const client = await upsertClientByEmail(env.DB, { email: 'dana@x.com', name: 'D', phone: '0501234567' })
    const id = (await book(env.DB, { clientId: client.id, treatment, startMs: Date.now() + 23 * 3_600_000 }))!
    const cookie = await signIn('dana@x.com')
    const res = await post(`/account/${id}/cancel`, {}, cookie)
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('בתשלום מלא')
    expect((await apptOf('dana@x.com')).status).toBe('booked')
  })
  it('emails the waiting list when a time is freed', async () => {
    const waiting = await signIn('wait@x.com')
    await whileFull(() => post('/waitlist', { treatment: '3', date, first_name: 'ממתינה', last_name: 'לוי', phone: '0502222222' }, waiting))
    const cookie = await bookAs('dana@x.com', slots[0]!)
    await post(`/account/${(await apptOf('dana@x.com')).id}/cancel`, {}, cookie)
    expect((await mails(`to_email = 'wait@x.com' AND priority = 1`))).toHaveLength(1)
  })
})
