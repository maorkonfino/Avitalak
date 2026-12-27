import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import { app } from '../src/index'
import { get, ORIGIN, post, signIn } from './helpers'

let owner: string
let key: string
const page = async (path: string, cookie = '') => (await get(path, cookie)).text()

function upload(slot: string) {
  const form = new FormData()
  form.set('photo', new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0])], 'p.jpg', { type: 'image/jpeg' }))
  return app.request(`/admin/photos/${slot}`, { method: 'POST', headers: { origin: ORIGIN, cookie: owner }, body: form }, env)
}

beforeAll(async () => {
  owner = await signIn('owner@example.com')
  await post('/admin/categories', { name: 'טיפולי פנים' }, owner)
  key = (await env.DB.prepare("SELECT key FROM categories WHERE name = 'טיפולי פנים'").first<{ key: string }>())!.key
  await post('/admin/treatments', { name: 'ניקוי', category: key, duration: '30', price: '100', sort: '1', active: 'on' }, owner)
})

describe('a picture for a category she added', () => {
  it('has its own place among the photos, and a way there from the categories', async () => {
    expect(await page('/admin/photos', owner)).toContain(`action="/admin/photos/${key}"`)
    expect(await page('/admin/photos', owner)).not.toContain('action="/admin/photos/courses"')
    expect(await page('/admin/treatments?categories=1', owner)).toContain('href="/admin/photos"')
  })

  it('lists the site pictures first, then the categories in the order of the site', async () => {
    const order = async () =>
      [...(await page('/admin/photos', owner)).matchAll(/action="\/admin\/photos\/([^"/]+)"/g)].map((m) => m[1])
    const fixed = ['hero', 'gallery-1', 'gallery-2', 'gallery-3', 'gallery-4', 'portrait']
    const categories = async () =>
      (await env.DB.prepare("SELECT key FROM categories WHERE key <> 'courses' ORDER BY sort, key").all<{ key: string }>()).results.map((r) => r.key)
    expect(await order()).toEqual([...fixed, ...(await categories())])
    await post(`/admin/categories/${key}/move`, { dir: 'up' }, owner)
    expect(await order()).toEqual([...fixed, ...(await categories())])
  })

  it('keeps an empty frame where there is no picture yet, so the buttons line up', async () => {
    expect(await page('/admin/photos', owner)).toContain('class="thumb empty"')
  })

  it('is a text tab until she uploads one, then a picture tab', async () => {
    const tab = async () => (await page('/')).split(`id="cat-${key}"`)[1]!.split('</label>')[0]!
    expect(await tab()).not.toContain('<img')
    expect((await upload(key)).status).toBe(302)
    expect(await tab()).toContain(`src="/photo/${key}?v=`)
    expect((await get(`/photo/${key}`)).status).toBe(200)
  })

  it('refuses a place that does not exist', async () => {
    expect((await upload('c999')).status).toBe(404)
    expect((await upload('courses')).status).toBe(404)
  })

  it('goes away with the category', async () => {
    const { id } = (await env.DB.prepare('SELECT id FROM treatments WHERE category = ?').bind(key).first<{ id: number }>())!
    await post(`/admin/treatments/${id}/delete`, {}, owner)
    await post(`/admin/categories/${key}/delete`, {}, owner)
    expect(await env.DB.prepare('SELECT count(*) AS n FROM photos WHERE slot = ?').bind(key).first('n')).toBe(0)
  })
})
