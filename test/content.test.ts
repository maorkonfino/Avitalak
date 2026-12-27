import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { getHours, getSettings } from '../src/db/schedule'
import { getTreatment, listTreatments, saveTreatment } from '../src/db/treatments'

describe('seeded content', () => {
  it('has the 34 treatments of the Wix site, 3 of them courses', async () => {
    const all = await listTreatments(env.DB)
    expect(all).toHaveLength(34)
    const count = (c: string) => all.filter((t) => t.category === c).length
    expect([count('brows'), count('lashes'), count('nails'), count('packages'), count('specials'), count('courses')])
      .toEqual([7, 2, 7, 12, 3, 3])
  })

  it('keeps name, duration and price', async () => {
    const t = (await listTreatments(env.DB)).find((x) => x.name === 'הרמת גבות')
    expect(t).toMatchObject({ duration_min: 30, price_ils: 240, category: 'brows' })
  })

  it('hides a treatment from the public list but not from management', async () => {
    const [first] = await listTreatments(env.DB)
    await saveTreatment(env.DB, { ...first!, active: 0 })
    expect((await listTreatments(env.DB)).some((t) => t.id === first!.id)).toBe(false)
    expect((await listTreatments(env.DB, { includeHidden: true })).some((t) => t.id === first!.id)).toBe(true)
    expect((await getTreatment(env.DB, first!.id))?.active).toBe(0)
  })

  it('starts with the agreed booking settings and hours', async () => {
    expect(await getSettings(env.DB)).toEqual({ slotStep: 15, horizonDays: 60, noticeHours: 24, gapMin: 0 })
    const { weekly, overrides } = await getHours(env.DB, '2027-01-01', '2027-01-31')
    expect(weekly).toHaveLength(7)
    expect(weekly[0]).toMatchObject([{ start: 540, end: 1080 }])
    expect(weekly[5]).toEqual([])
    expect(overrides).toEqual([])
  })
})
