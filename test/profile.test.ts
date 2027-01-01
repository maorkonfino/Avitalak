import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { getClientByEmail, upsertClientByEmail } from '../src/db/clients'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal } from '../src/lib/time'
import { codeFor, get, post, signIn, wipe } from './helpers'

const slot = async () => {
  const t = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  return [...(await openSlots(env.DB, t, from, addDays(from, 14), Date.now())).values()][0]![0]!
}
const details = async (extra: Record<string, string>) => ({
  start: String(await slot()), first_name: 'דנה', last_name: 'לוי', phone: '050-1234567', email: 'dana@x.com', policy: 'on', ...extra,
})

beforeEach(wipe)

describe('details required of a new client', () => {
  it('asks for first and last name separately while booking', async () => {
    const html = await (await get(`/book/3/details?start=${await slot()}`, await signIn('new@x.com'))).text()
    expect(html).toContain('name="first_name"')
    expect(html).toContain('name="last_name"')
  })

  it.each([
    [{ first_name: '' }, 'חסר שם פרטי'],
    [{ last_name: '' }, 'חסר שם משפחה'],
    [{ phone: '04-9999999' }, 'טלפון נייד'],
    [{ email: 'dana' }, 'הדוא&quot;ל'],
  ])('does not book with %o', async (missing, message) => {
    const res = await post('/book/3/details', await details(missing))
    expect(res.status).toBe(400)
    expect(await res.text()).toContain(message)
  })

  it('asks a client who has only one name for the other', async () => {
    await upsertClientByEmail(env.DB, { email: 'dana@x.com', name: 'דנה', phone: '0501234567' })
    const cookie = await signIn('dana@x.com')
    const html = await (await get(`/book/3/details?start=${await slot()}`, cookie)).text()
    expect(html).toMatch(/name="first_name"[^>]*value="דנה"/)
    expect(html).toMatch(/name="last_name"[^>]*value=""/)
  })

  it('sends someone who signs in for the first time to fill in their details', async () => {
    await post('/login', { email: 'new@x.com' })
    const res = await post('/login/confirm', { email: 'new@x.com', code: await codeFor('new@x.com'), next: '/book/3' })
    expect(res.headers.get('location')).toBe('/signup?next=%2Fbook%2F3')
    const cookie = res.headers.get('set-cookie')!.split(';')[0]!
    expect((await get('/signup?next=/book/3', cookie)).status).toBe(200)
    const bad = await post('/signup', { first_name: 'נועה', last_name: '', phone: '0501234567', next: '/book/3' }, cookie)
    expect(bad.status).toBe(400)
    const saved = await post('/signup', { first_name: 'נועה', last_name: 'כהן', phone: '050 123 4567', next: '/book/3' }, cookie)
    expect(saved.headers.get('location')).toBe('/book/3')
    expect(await getClientByEmail(env.DB, 'new@x.com')).toMatchObject({ name: 'נועה כהן', phone: '050 123 4567', marketing_opt_in: 0 })
    expect((await get('/signup?next=/book/3', cookie)).headers.get('location')).toBe('/book/3')
  })

  it('does not ask her, the owner', async () => {
    const cookie = await signIn('owner@example.com')
    expect((await get('/signup', cookie)).headers.get('location')).toBe('/account')
  })

  it('joins the waiting list only with all of them', async () => {
    const cookie = await signIn('new@x.com')
    const date = addDays(toLocal(Date.now()).date, 3)
    const html = await (await get('/book/3', cookie)).text()
    expect(html).toContain('name="last_name"')
    await post('/waitlist', { treatment: '3', date, first_name: 'נועה', phone: '0501234567' }, cookie)
    expect(await getClientByEmail(env.DB, 'new@x.com')).toBeNull()
  })
})
