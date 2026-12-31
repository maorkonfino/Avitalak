import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal } from '../src/lib/time'
import { get, post, signIn, wipe } from './helpers'

let owner: string
/** A Saturday, closed by the weekly hours. */
let saturday: string

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  saturday = addDays(toLocal(Date.now()).date, 7)
  while (new Date(`${saturday}T00:00:00Z`).getUTCDay() !== 6) saturday = addDays(saturday, 1)
})

const openDay = async (extra: Record<string, string> = {}) => {
  const address = String((await getTreatment(env.DB, 3))!.address_id)
  return post('/admin/hours/override', { date: saturday, kind: 'open', address, start: '10:00', end: '14:00', ...extra }, owner)
}
const offered = async (id: number) => (await openSlots(env.DB, (await getTreatment(env.DB, id))!, saturday, saturday, Date.now())).size > 0
/** Two treatments given at the same clinic. */
const pair = async () => {
  const address = (await getTreatment(env.DB, 3))!.address_id
  const other = await env.DB.prepare('SELECT id FROM treatments WHERE address_id = ? AND id != 3 AND active = 1 AND days IS NULL LIMIT 1').bind(address).first<number>('id')
  return [3, other!] as const
}

describe('a special day for chosen treatments', () => {
  it('is for all of them unless some are ticked', async () => {
    const [a, b] = await pair()
    expect(await (await get('/admin/hours', owner)).text()).toMatch(/name="allTreatments" checked/)
    await openDay({ allTreatments: 'on' })
    expect([await offered(a), await offered(b)]).toEqual([true, true])
  })

  it('offers only the ticked ones, and lists which', async () => {
    const [a, b] = await pair()
    await openDay({ [`t${a}`]: 'on' })
    expect([await offered(a), await offered(b)]).toEqual([true, false])
    expect(await (await get('/admin/hours', owner)).text()).toContain(`רק: ${(await getTreatment(env.DB, a))!.name}`)
  })

  it('offers a ticked one even on a weekday it is not normally given', async () => {
    await env.DB.exec("UPDATE treatments SET days = '1' WHERE id = 3")
    await openDay()
    expect(await offered(3)).toBe(false)
    await openDay({ t3: 'on' })
    expect(await offered(3)).toBe(true)
    await env.DB.exec('UPDATE treatments SET days = NULL WHERE id = 3')
  })

  it('refuses a treatment given at another address than the one chosen', async () => {
    const other = (await env.DB.prepare('SELECT id FROM addresses WHERE id != ?').bind((await getTreatment(env.DB, 3))!.address_id).first<number>('id'))!
    const res = await openDay({ t3: 'on', address: String(other) })
    expect(res.status).toBe(400)
    expect(await env.DB.prepare('SELECT count(*) AS n FROM overrides').first('n')).toBe(0)
  })
})
