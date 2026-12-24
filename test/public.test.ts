import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { getTreatment, saveTreatment } from '../src/db/treatments'
import { app } from '../src/index'

const page = async (path: string) => {
  const res = await app.request(path, {}, env)
  return { status: res.status, html: await res.text() }
}

describe('public pages', () => {
  it('shows the home page in Hebrew with the logo, treatments and prices', async () => {
    const { status, html } = await page('/')
    expect(status).toBe(200)
    expect(html).toContain('dir="rtl"')
    expect(html).toContain('/logo.avif')
    expect(html).toContain('/avital-photo.avif')
    expect(html).toContain('הרמת גבות')
    expect(html).toContain('240 ₪')
    expect(html).toContain('href="/book/3"')
  })
  it('reflects a price change at once and drops hidden treatments', async () => {
    const t = (await getTreatment(env.DB, 3))!
    await saveTreatment(env.DB, { ...t, price_ils: 257 })
    expect((await page('/')).html).toContain('257 ₪')
    await saveTreatment(env.DB, { ...t, active: 0 })
    expect((await page('/')).html).not.toContain('href="/book/3"')
    await saveTreatment(env.DB, t)
  })
  it('lists exactly the three courses on the courses page', async () => {
    const { html } = await page('/courses')
    expect(html.match(/href="\/book\/\d+"/g)).toHaveLength(3)
  })
  it.each([
    ['/about', 'נעים להכיר'],
    ['/policies', 'ביטול תור עד 24 שעות'],
  ])('serves %s', async (path, text) => {
    const { status, html } = await page(path)
    expect(status).toBe(200)
    expect(html).toContain(text)
  })
})
