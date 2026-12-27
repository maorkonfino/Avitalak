import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { get, post, signIn, wipe } from './helpers'

let owner: string

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
})

const page = async (path: string) => (await get(path, owner)).text()

describe('times', () => {
  it('are picked from 24-hour lists, never the browser picker that may show AM and PM', async () => {
    await post('/admin/appointments', { treatment: '3', date: '2027-03-07', time: '14:05', name: 'נועה', phone: '0503333333' }, owner)
    const id = (await env.DB.prepare('SELECT id FROM appointments').first<{ id: number }>())!.id
    for (const path of ['/admin/hours', '/admin/appointments/new', `/admin/appointments/${id}`]) {
      const html = await page(path)
      expect(html).not.toContain('type="time"')
      expect(html).toContain('<option value="14:00">14:00</option>')
    }
    // A time that is not on the quarter hour stays as it is.
    expect(await page(`/admin/appointments/${id}`)).toContain('<option value="14:05" selected="">14:05</option>')
  })
  it('keeps the chosen hours selected', async () => {
    const html = await page('/admin/hours')
    expect(html).toContain('<option value="09:00" selected="">09:00</option>')
    expect(html).toContain('<option value="18:00" selected="">18:00</option>')
  })
})
