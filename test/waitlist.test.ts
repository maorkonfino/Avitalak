import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createClient, getClientByEmail } from '../src/db/clients'
import { openSlots } from '../src/db/open'
import { getTreatment, type Treatment } from '../src/db/treatments'
import { addDays, formatHe, toLocal } from '../src/lib/time'
import { onFreed } from '../src/mail/jobs'
import { get, mails, post, signIn, whileFull, wipe } from './helpers'

let owner: string
let treatment: Treatment
let date: string
let slots: number[]

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  await env.DB.exec('DELETE FROM outbox')
  treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  ;[date, slots] = [...(await openSlots(env.DB, treatment, from, addDays(from, 14), Date.now()))][0]!
})

const clock = (ms: number) => toLocal(ms).minutes
const freed = (start: number) => ({ start_ms: start, end_ms: start + treatment.duration_min * 60_000 })
type Entry = { id: number; date: string; date_to: string | null; part: string }
const entries = async () => (await env.DB.prepare('SELECT * FROM waitlist').all<Entry>()).results

async function wait(extra: Record<string, string>, email = 'dana@x.com') {
  const cookie = await signIn(email)
  const res = await whileFull(() => join(cookie, extra))
  return { cookie, res }
}
const join = (cookie: string, extra: Record<string, string>) =>
  post('/waitlist', { treatment: '3', date, first_name: 'ממתינה', last_name: 'לוי', phone: '0502222222', ...extra }, cookie)

describe('waiting list', () => {
  it('offers times that are already free instead of adding her', async () => {
    const res = await join(await signIn('dana@x.com'), { part: 'noon' })
    const html = await res.text()
    expect(html).toContain('יש כבר שעות פנויות')
    const offered = [...html.matchAll(/details\?start=(\d+)/g)].map((m) => Number(m[1]))
    expect(offered.length).toBeGreaterThan(0)
    expect(offered.length).toBeLessThanOrEqual(6)
    for (const s of offered) expect(toLocal(s).date === date && clock(s) >= 720 && clock(s) < 960).toBe(true)
    expect(await entries()).toHaveLength(0)
  })
  it('takes a range of dates and a part of the day', async () => {
    await wait({ dateTo: addDays(date, 6), part: 'morning' })
    expect(await entries()).toMatchObject([{ date, date_to: addDays(date, 6), part: 'morning' }])
  })
  it('rejects a range that ends before it starts, or runs over a month', async () => {
    await wait({ dateTo: addDays(date, -1) })
    await wait({ dateTo: addDays(date, 40) })
    expect(await entries()).toHaveLength(0)
  })
  it('emails when a time frees up inside the range, at the wanted part of the day', async () => {
    await wait({ date: addDays(date, -1), dateTo: date, part: 'evening' })
    await env.DB.exec('DELETE FROM outbox')
    await onFreed(env, freed(slots.find((s) => clock(s) >= 960)!))
    expect(await mails(`to_email = 'dana@x.com'`)).toHaveLength(1)
  })
  it('stays quiet when the freed time is not one she asked for, even with other times free', async () => {
    await wait({ part: 'evening' })
    await env.DB.exec('DELETE FROM outbox')
    await onFreed(env, freed(slots.find((s) => clock(s) < 720)!))
    expect(await mails(`to_email = 'dana@x.com'`)).toHaveLength(0)
  })
  it('names the time she can book, not where the cancelled appointment began', async () => {
    await wait({ part: 'noon' })
    await env.DB.exec('DELETE FROM outbox')
    const noon = slots.find((s) => clock(s) === 720)!
    await onFreed(env, { start_ms: noon - 30 * 60_000, end_ms: noon + 60 * 60_000 })
    const [mail] = await mails(`to_email = 'dana@x.com'`)
    expect(mail!.body).toContain(formatHe(noon))
    expect(mail!.body).not.toContain(formatHe(noon - 30 * 60_000))
  })
  it('keeps the cancellation policy off the page for picking a time', async () => {
    expect(await (await get('/book/3')).text()).not.toContain('ביטול מאוחר יותר')
  })
  it('stays quiet when nothing is free at that part of the day', async () => {
    await wait({ part: 'evening' })
    await env.DB.exec('DELETE FROM outbox')
    await env.DB.prepare('INSERT INTO calendar_busy VALUES (?, ?)')
      .bind(slots.find((s) => clock(s) >= 960)!, slots.at(-1)! + 86_000_000 / 10)
      .run()
    await onFreed(env, freed(slots.find((s) => clock(s) >= 960)!))
    expect(await mails(`to_email = 'dana@x.com'`)).toHaveLength(0)
  })
  it('shows her matching times and books one in a tap', async () => {
    await wait({ part: 'noon' })
    await env.DB.exec('DELETE FROM outbox')
    const html = await (await get('/admin/waitlist', owner)).text()
    const offered = [...html.matchAll(/name="start" value="(\d+)"/g)].map((m) => Number(m[1]))
    expect(offered).toHaveLength(3)
    for (const s of offered) expect(clock(s) >= 720 && clock(s) < 960).toBe(true)
    const id = (await entries())[0]!.id
    const res = await post(`/admin/waitlist/${id}/book`, { start: String(offered[0]) }, owner)
    expect(res.status).toBe(302)
    expect(await entries()).toHaveLength(0)
    const booked = await env.DB.prepare('SELECT * FROM appointments').first<{ start_ms: number; client_id: number }>()
    expect(booked).toMatchObject({ start_ms: offered[0], client_id: (await getClientByEmail(env.DB, 'dana@x.com'))!.id })
    expect(await mails(`to_email = 'dana@x.com'`)).toHaveLength(1)
  })
  it('will not book a time that is not on offer', async () => {
    await wait({ part: 'noon' })
    const id = (await entries())[0]!.id
    const morning = slots.find((s) => clock(s) < 720)!
    expect((await post(`/admin/waitlist/${id}/book`, { start: String(morning) }, owner)).status).toBe(409)
    expect(await env.DB.prepare('SELECT count(*) AS n FROM appointments').first('n')).toBe(0)
  })
  it('keeps an old single-day entry working', async () => {
    const client = await createClient(env.DB, { name: 'ישנה', phone: '0501111111' })
    await env.DB.prepare('INSERT INTO waitlist (client_id, treatment_id, date, created_at) VALUES (?, 3, ?, 0)').bind(client.id, date).run()
    expect(await (await get('/admin/waitlist', owner)).text()).toContain('ישנה')
  })
  it('drops the entry once she books a day inside her range', async () => {
    const { cookie } = await wait({ date: addDays(date, -1), dateTo: date })
    await post('/book/3/details', { start: String(slots[0]), first_name: 'ממתינה', last_name: 'לוי', phone: '0502222222', email: 'dana@x.com', policy: 'on' }, cookie)
    expect(await entries()).toHaveLength(0)
  })
})
