import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { book, canClientChange, forClient, move, setStatus } from '../src/db/appointments'
import { createClient, upsertClientByEmail } from '../src/db/clients'
import { getTreatment, type Treatment } from '../src/db/treatments'
import { toUtc } from '../src/lib/time'

const at = (h: number, m = 0) => toUtc('2027-01-10', h * 60 + m)
let treatment: Treatment
let clientId: number

beforeEach(async () => {
  await env.DB.exec('DELETE FROM appointments')
  await env.DB.exec('DELETE FROM clients')
  treatment = (await getTreatment(env.DB, 3))! // 30 minutes
  clientId = (await createClient(env.DB, { name: 'Dana', phone: '050' })).id
})

const reserve = (startMs: number, gapMin = 0) => book(env.DB, { clientId, treatment, startMs, gapMin })

describe('appointments', () => {
  it('gives a contested slot to exactly one booking', async () => {
    const ids = await Promise.all([reserve(at(10)), reserve(at(10))])
    expect(ids.filter((id) => id !== null)).toHaveLength(1)
  })
  it('allows back-to-back bookings, unless a gap is required', async () => {
    expect(await reserve(at(10))).not.toBeNull()
    expect(await reserve(at(10, 30), 15)).toBeNull()
    expect(await reserve(at(10, 30))).not.toBeNull()
  })
  it('frees a cancelled slot', async () => {
    const id = (await reserve(at(10)))!
    await setStatus(env.DB, id, 'cancelled')
    expect(await reserve(at(10))).not.toBeNull()
  })
  it('refuses to move onto another booking and leaves it unchanged', async () => {
    await reserve(at(10))
    const id = (await reserve(at(11)))!
    expect(await move(env.DB, id, at(10, 15), 0)).toBe(false)
    expect((await forClient(env.DB, clientId)).find((a) => a.id === id)?.start_ms).toBe(at(11))
  })
  it('moves onto a time overlapping only itself', async () => {
    const id = (await reserve(at(10)))!
    expect(await move(env.DB, id, at(10, 15), 0)).toBe(true)
    const [a] = await forClient(env.DB, clientId)
    expect([a!.start_ms, a!.end_ms]).toEqual([at(10, 15), at(10, 45)])
  })
  it('records the price at booking time', async () => {
    await reserve(at(10))
    expect((await forClient(env.DB, clientId))[0]).toMatchObject({ price_ils: 240, treatment_name: 'הרמת גבות' })
  })
})

describe('clients', () => {
  it('treats differently typed addresses as one client', async () => {
    const a = await upsertClientByEmail(env.DB, { email: ' A@X.com ', name: 'A', phone: '1' })
    const b = await upsertClientByEmail(env.DB, { email: 'a@x.com', name: 'A', phone: '2' })
    expect(b.id).toBe(a.id)
    expect(b).toMatchObject({ email: 'a@x.com', phone: '2' })
  })
  it('does not withdraw consent when a later booking leaves the box empty', async () => {
    await upsertClientByEmail(env.DB, { email: 'a@x.com', name: 'A', phone: '1', optIn: true })
    const again = await upsertClientByEmail(env.DB, { email: 'a@x.com', name: 'A', phone: '1' })
    expect(again.marketing_opt_in).toBe(1)
  })
})

describe('the 24-hour rule', () => {
  const now = at(9)
  it('allows changes more than 24 hours ahead only', () => {
    expect(canClientChange(now + 24 * 3_600_000 + 60_000, now)).toBe(true)
    expect(canClientChange(now + 24 * 3_600_000 - 60_000, now)).toBe(false)
  })
})
