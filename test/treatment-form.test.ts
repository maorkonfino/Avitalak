import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { getTreatment } from '../src/db/treatments'
import { post, signIn, wipe } from './helpers'

let owner: string
beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
})

const typed = {
  name: 'שם חדש', category: 'brows', duration: '45', buffer: '15', price: '500', priceMax: '400',
  step: '60', sort: '7', description: 'תיאור שהקלדתי', day2: 'on',
}

describe('a treatment form with a mistake in it', () => {
  it('comes back with everything she typed, still editing the same treatment', async () => {
    const before = await getTreatment(env.DB, 3)
    const res = await post('/admin/treatments', { id: '3', ...typed }, owner)
    const html = await res.text()
    expect(res.status).toBe(400)
    expect(await getTreatment(env.DB, 3)).toEqual(before)
    expect(html).toContain('<input type="hidden" name="id" value="3"/>')
    for (const value of ['שם חדש', '45', '15', '500', '400', '60', '7']) expect(html).toContain(`value="${value}"`)
    expect(html).toContain('>תיאור שהקלדתי</textarea>')
    expect(html).toMatch(/name="day2" checked/)
    expect(html).not.toMatch(/name="active" checked/)
  })

  it('stays a new one when it was new', async () => {
    const html = await (await post('/admin/treatments', typed, owner)).text()
    expect(html).not.toContain('name="id"')
    expect(html).toContain('value="שם חדש"')
  })
})
