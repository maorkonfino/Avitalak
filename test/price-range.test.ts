import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { book, getAppointment } from '../src/db/appointments'
import { createClient } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import { notify } from '../src/mail/jobs'
import { get, mails, post, signIn, wipe } from './helpers'

const RANGE = '240 עד 400 ₪'
const fields = { id: '3', name: 'הרמת גבות', category: 'brows', duration: '30', price: '240', sort: '3', active: 'on' }
let owner: string

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
})
afterEach(() => env.DB.exec('UPDATE treatments SET price_max_ils = NULL'))

const save = (extra: Record<string, string>) => post('/admin/treatments', { ...fields, ...extra }, owner)
const max = async () => (await getTreatment(env.DB, 3))!.price_max_ils
const page = async (path: string, cookie = '') => (await get(path, cookie)).text()

describe('a price that is a range', () => {
  it('is set in the treatment form, kept when the form does not send it, and cleared when emptied', async () => {
    expect(await page('/admin/treatments?id=3', owner)).toContain('name="priceMax"')
    await save({ priceMax: '400' })
    expect(await max()).toBe(400)
    await save({})
    expect(await max()).toBe(400)
    await save({ priceMax: '' })
    expect(await max()).toBeNull()
  })

  it('has to be above the price', async () => {
    expect((await save({ priceMax: '200' })).status).toBe(400)
    expect(await max()).toBeNull()
  })

  it('is what the customer sees on the site, when booking and in messages', async () => {
    await save({ priceMax: '400' })
    expect(await page('/')).toContain(RANGE)
    expect(await page('/book/3')).toContain(RANGE)
    const client = await createClient(env.DB, { name: 'דנה', phone: '0501234567', email: 'dana@x.com' })
    const id = (await book(env.DB, { clientId: client.id, treatment: (await getTreatment(env.DB, 3))!, startMs: Date.now() + 3 * 86_400_000, gapMin: 0 }))!
    await notify(env, 'booked', id, false)
    expect((await mails("to_email = 'dana@x.com'"))[0]!.body).toContain(RANGE)
    expect(await page('/account', await signIn('dana@x.com'))).toContain(RANGE)
    expect((await getAppointment(env.DB, id))!.price_max_ils).toBe(400)
  })
})
