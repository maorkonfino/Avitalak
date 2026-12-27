import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal, toUtc } from '../src/lib/time'
import { get, post, signIn } from './helpers'

const A = 3
const B = 8
let owner: string
const today = toLocal(Date.now()).date
/** A Sunday at least a week ahead. */
const sunday = (() => {
  let d = addDays(today, 7)
  while (new Date(`${d}T00:00:00Z`).getUTCDay() !== 0) d = addDays(d, 1)
  return d
})()

const clocks = async (id: number, date = sunday) =>
  ((await openSlots(env.DB, (await getTreatment(env.DB, id))!, date, date, Date.now())).get(date) ?? []).map((ms) => toLocal(ms).minutes)
const save = (fields: Record<string, string>) => post('/admin/hours/weekly', fields, owner)
const HOURS = { a0a: '1', s0a: '09:00', e0a: '14:00', a0b: '2', s0b: '16:00', e0b: '20:00' }
const page = async (path = '/admin/hours') => (await get(path, owner)).text()

beforeAll(async () => {
  owner = await signIn('owner@example.com')
  await env.DB.prepare('UPDATE treatments SET address_id = 2 WHERE id = ?').bind(B).run()
  await save(HOURS)
})

describe('hours for each clinic', () => {
  it('keeps two rows a day, each with its clinic, showing what was saved', async () => {
    const html = await page()
    expect(html.match(/name="s0[a-z]"/g)).toHaveLength(2)
    const chosen = (name: string) => html.split(`name="${name}"`)[1]!.split('</select>')[0]!.match(/value="(\d+)" selected/)![1]
    expect([chosen('a0a'), chosen('a0b')]).toEqual(['1', '2'])
  })

  it('offers a treatment only during the hours of its own clinic', async () => {
    const [a, b] = [await clocks(A), await clocks(B)]
    expect(a[0]).toBe(9 * 60)
    expect(a.every((m) => m < 14 * 60)).toBe(true)
    expect(b[0]).toBe(16 * 60)
    expect(b.every((m) => m < 20 * 60)).toBe(true)
  })

  it('will not let her be in two places at once', async () => {
    const res = await save({ ...HOURS, s0b: '13:00' })
    expect(res.status).toBe(400)
    expect(await res.text()).toContain('בדקי את השעות ביום ראשון')
    expect((await clocks(B))[0]).toBe(16 * 60)
  })

  it('gives special hours to one clinic, replacing that whole day', async () => {
    const date = addDays(sunday, 7)
    await post('/admin/hours/override', { date, kind: 'open', start: '10:00', end: '14:00', address: '2' }, owner)
    expect((await clocks(B, date))[0]).toBe(10 * 60)
    expect(await clocks(A, date)).toEqual([])
    expect(await page()).toContain('פתוח 10:00–14:00 · אזמרגד')
  })

  it('closes both clinics on a closed day', async () => {
    const date = addDays(sunday, 14)
    await post('/admin/hours/override', { date, kind: 'closed', address: '2' }, owner)
    expect(await clocks(A, date)).toEqual([])
    expect(await clocks(B, date)).toEqual([])
  })

  it('gives a moved appointment the address its treatment has by then', async () => {
    await post('/admin/appointments', { treatment: String(A), date: sunday, time: '09:00', name: 'נועה', phone: '0501234567', email: '' }, owner)
    const { id } = (await env.DB.prepare('SELECT max(id) AS id FROM appointments').first<{ id: number }>())!
    await env.DB.prepare('UPDATE treatments SET address_id = 2 WHERE id = ?').bind(A).run()
    await post(`/admin/appointments/${id}/move`, { date: sunday, time: '17:00' }, owner)
    const row = await env.DB.prepare('SELECT address, start_ms FROM appointments WHERE id = ?').bind(id).first<{ address: string; start_ms: number }>()
    expect(row!.start_ms).toBe(toUtc(sunday, 17 * 60))
    expect(row!.address).toContain('אזמרגד')
    await env.DB.prepare('UPDATE treatments SET address_id = 1 WHERE id = ?').bind(A).run()
  })
})
