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

describe('the pictures that came with the site', () => {
  const card = async (slot: string) =>
    (await page('/admin/photos', owner)).split('<section').find((s) => s.includes(`action="/admin/photos/${slot}"`))!

  it('include one for the treatment packages', async () => {
    expect(await page('/')).toContain('src="/photos/packages.jpg"')
    expect(await card('packages')).toContain('הסרת התמונה')
  })

  it('can be removed from a category, leaving a text tab, and brought back', async () => {
    expect(await card('brows')).toContain('הסרת התמונה')
    await post('/admin/photos/brows/remove', {}, owner)
    expect(await card('brows')).toContain('class="thumb empty"')
    expect(await page('/')).not.toContain('/photos/brows.jpg')
    expect((await get('/photo/brows')).status).toBe(404)

    await post('/admin/photos/brows/restore', {}, owner)
    expect(await card('brows')).toContain('/photos/brows.jpg')
  })

  it('are removed altogether, also after she replaced one', async () => {
    await upload('nails')
    await post('/admin/photos/nails/remove', {}, owner)
    expect(await card('nails')).toContain('class="thumb empty"')
    expect(await card('nails')).not.toContain('הסרת התמונה')
  })

  it('stay on the page itself, where she can only replace them', async () => {
    expect(await card('hero')).not.toContain('הסרת התמונה')
    await post('/admin/photos/hero/remove', {}, owner)
    expect(await card('hero')).toContain('/photos/hero.jpg')
    await upload('hero')
    expect(await card('hero')).toContain('חזרה לתמונה הקודמת')
  })
})

describe('under the category tabs', () => {
  it('there is nothing but treatments', async () => {
    expect(await page('/')).not.toContain('class="offer"')
  })
})

describe('the foot of the page', () => {
  it('names the cancellation policy as a policy', async () => {
    expect(await page('/')).toContain('>מדיניות ביטולים, פרטיות ונגישות</a>')
  })
})

describe('cropping', () => {
  it('frames each picture in the shape the site shows it in', async () => {
    const html = await page('/admin/photos', owner)
    const ratio = (slot: string) => html.split(`action="/admin/photos/${slot}"`)[1]!.match(/data-ratio="([^"]+)"/)![1]
    expect([ratio('hero'), ratio('gallery-1'), ratio('portrait'), ratio('brows')]).toEqual(['4/3', '1/1', '344/442', '1/1'])
  })
})
