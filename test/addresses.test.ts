import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import { getAppointment } from '../src/db/appointments'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal } from '../src/lib/time'
import { get, mails, post, signIn } from './helpers'

const FIRST = 'שוהם 11 דירה 14, עלי זהב'
const SECOND = 'אזמרגד 22, עלי זהב'
let owner: string
let start: number
const page = async (path: string, cookie = '') => (await get(path, cookie)).text()
const edit = (address: string) =>
  post('/admin/treatments', { id: '3', name: 'הרמת גבות', category: 'brows', duration: '30', price: '240', sort: '3', active: 'on', address }, owner)

beforeAll(async () => {
  owner = await signIn('owner@example.com')
  // The treatment is moved to the second clinic below, which is open at the same times in this test.
  await env.DB.exec('INSERT INTO weekly_hours (weekday, start_min, end_min, address_id) SELECT weekday, start_min, end_min, 2 FROM weekly_hours')
  const from = addDays(toLocal(Date.now()).date, 3)
  start = [...(await openSlots(env.DB, (await getTreatment(env.DB, 3))!, from, addDays(from, 14), Date.now()))][0]![1][0]!
})

describe('treatment addresses', () => {
  it('starts every treatment at the first of the two', async () => {
    const { results } = await env.DB.prepare('SELECT DISTINCT a.text FROM treatments t JOIN addresses a ON a.id = t.address_id').all<{ text: string }>()
    expect(results).toEqual([{ text: FIRST }])
  })

  it('offers both in a list on the treatment, and keeps the choice', async () => {
    const form = await page('/admin/treatments?id=3', owner)
    expect(form).toMatch(new RegExp(`<select name="address">[\\s\\S]*${FIRST}[\\s\\S]*${SECOND}`))
    await edit('2')
    expect((await getTreatment(env.DB, 3))!.address_id).toBe(2)
    expect((await edit('99')).status).toBe(400)
  })

  it('shows it while booking, and puts it in the email and on the appointment', async () => {
    expect(await page('/book/3')).toContain(SECOND)
    const cookie = await signIn('dana@x.com')
    expect(await page(`/book/3/details?start=${start}`, cookie)).toContain(SECOND)
    await post('/book/3/details', { start: String(start), first_name: 'דנה', last_name: 'לוי', phone: '0501234567', email: 'dana@x.com', policy: 'on' }, cookie)
    const id = (await env.DB.prepare('SELECT id FROM appointments').first<{ id: number }>())!.id
    expect((await getAppointment(env.DB, id))!.address).toBe(SECOND)
    expect((await mails(`to_email = 'dana@x.com' AND priority = 1`))[0]!.body).toContain(`כתובת: ${SECOND}`)
    expect(await page('/account', cookie)).toContain(SECOND)
    expect(await page(`/admin/appointments/${id}`, owner)).toContain(SECOND)
  })

  it('leaves what was booked at its address when she changes the treatment or the wording', async () => {
    await edit('1')
    await post('/admin/addresses/2', { text: 'אזמרגד 24, עלי זהב' }, owner)
    expect((await env.DB.prepare('SELECT address FROM appointments').first('address'))).toBe(SECOND)
    expect(await page('/admin/treatments?addresses=1', owner)).toContain('אזמרגד 24')
  })

  it('lets her add one, and remove one no treatment uses', async () => {
    await post('/admin/addresses', { text: 'כתובת חדשה 1' }, owner)
    const { id } = (await env.DB.prepare("SELECT id FROM addresses WHERE text = 'כתובת חדשה 1'").first<{ id: number }>())!
    expect((await post('/admin/addresses/1/delete', {}, owner)).status).toBe(400)
    await post(`/admin/addresses/${id}/delete`, {}, owner)
    expect(await page('/admin/treatments?addresses=1', owner)).not.toContain('כתובת חדשה 1')
  })

  it('can be dropped into a message she writes', async () => {
    expect(await page('/admin/messages', owner)).toContain(`data-insert="${FIRST}"`)
  })
})

describe('page footer', () => {
  it('no longer carries the old address', async () => {
    expect(await page('/')).not.toContain('איזמרגד 134')
  })
})
