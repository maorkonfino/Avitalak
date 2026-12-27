import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createClient } from '../src/db/clients'
import { getTreatment, saveTreatment, type Treatment } from '../src/db/treatments'
import { addDays, toLocal, toUtc } from '../src/lib/time'
import { get, post, signIn, wipe } from './helpers'

let owner: string
let nails: Treatment

const DAY = 86_400_000

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  nails = { ...(await getTreatment(env.DB, 3))!, return_weeks: 3, price_ils: 100 }
  await saveTreatment(env.DB, nails)
})

async function client(name: string) {
  return (await createClient(env.DB, { name, phone: '0501234567' })).id
}
const visit = (clientId: number, start: number, status = 'booked', price = 100, name = 'לק') =>
  env.DB.prepare(
    `INSERT INTO appointments (client_id, treatment_id, treatment_name, price_ils, start_ms, end_ms, status, created_at, updated_at)
     VALUES (?, 3, ?, ?, ?, ?, ?, 0, 0)`,
  ).bind(clientId, name, price, start, start + 1_800_000, status).run()
const page = async (path: string) => (await get(path, owner)).text()

describe('clients due to come back', () => {
  it('lists one whose last visit is older than the treatment allows', async () => {
    await visit(await client('ותיקה'), Date.now() - 30 * DAY)
    await visit(await client('טרייה'), Date.now() - 5 * DAY)
    const html = await page('/admin/returning')
    expect(html).toContain('ותיקה')
    expect(html).toContain('wa.me/972501234567')
    expect(html).not.toContain('טרייה')
  })
  it('leaves out one who already has the next appointment', async () => {
    const id = await client('קבעה')
    await visit(id, Date.now() - 30 * DAY)
    await visit(id, Date.now() + 3 * DAY)
    expect(await page('/admin/returning')).not.toContain('קבעה')
  })
  it('does not count a cancelled or missed visit', async () => {
    const id = await client('ביטלה')
    await visit(id, Date.now() - 30 * DAY, 'cancelled')
    await visit(id, Date.now() - 31 * DAY, 'no_show')
    expect(await page('/admin/returning')).not.toContain('ביטלה')
  })
  it('is set per treatment, and can be turned off', async () => {
    const fields = { id: '3', name: nails.name, category: nails.category, duration: '30', price: '100', sort: '1', active: 'on' }
    await post('/admin/treatments', { ...fields, returnWeeks: '8' }, owner)
    expect((await getTreatment(env.DB, 3))!.return_weeks).toBe(8)
    await post('/admin/treatments', { ...fields, returnWeeks: '' }, owner)
    expect((await getTreatment(env.DB, 3))!.return_weeks).toBeNull()
  })
})

describe('money summary', () => {
  const thisMonth = () => toLocal(Date.now()).date.slice(0, 7)
  const lastMonth = () => addDays(`${thisMonth()}-01`, -1).slice(0, 7)

  it('counts what was done, per month, and the no-shows apart', async () => {
    const id = await client('א')
    const inLast = toUtc(`${lastMonth()}-10`, 600)
    await visit(id, inLast, 'done', 150)
    await visit(id, inLast + DAY, 'booked', 200)
    await visit(id, inLast + 2 * DAY, 'no_show', 999)
    await visit(id, inLast + 3 * DAY, 'cancelled', 999)
    await visit(id, Date.now() + 2 * DAY, 'booked', 999)
    const html = await page(`/admin/summary?month=${lastMonth()}`)
    expect(html).toContain('350 ₪')
    expect(html).toContain('2 טיפולים')
    expect(html).toContain('1 לא הגיעו')
    expect(html).toContain('1 ביטולים')
    expect(html).not.toContain('999')
  })
  it('ranks the treatments of the month', async () => {
    const id = await client('א')
    const at = toUtc(`${lastMonth()}-10`, 600)
    await visit(id, at, 'done', 80, 'גבות')
    await visit(id, at + DAY, 'done', 300, 'ציפורניים')
    const html = await page(`/admin/summary?month=${lastMonth()}`)
    expect(html.indexOf('ציפורניים · ')).toBeLessThan(html.indexOf('גבות · '))
  })
  it('is for the owner only', async () => {
    const other = await signIn('client@x.com')
    for (const path of ['/admin/summary', '/admin/returning']) expect((await get(path, other)).status).toBe(403)
  })
})
