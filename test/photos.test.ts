import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { app } from '../src/index'
import { get, ORIGIN, post, signIn, wipe } from './helpers'

let owner: string

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
})

const jpeg = (size = 1000) => {
  const bytes = new Uint8Array(size).map((_, i) => i % 251)
  bytes.set([0xff, 0xd8, 0xff, 0xe0])
  return bytes
}

function upload(slot: string, bytes: Uint8Array, cookie = owner) {
  const body = new FormData()
  body.set('photo', new File([bytes], 'a.jpg', { type: 'image/jpeg' }))
  return app.request(`/admin/photos/${slot}`, { method: 'POST', headers: { origin: ORIGIN, cookie }, body }, env)
}

const home = async () => (await get('/')).text()

describe('her own photos', () => {
  it('shows the stand-ins until she uploads', async () => {
    expect(await home()).toContain('src="/photos/hero.jpg"')
    expect((await get('/photo/hero')).status).toBe(404)
  })
  it('replaces a photo on the site with exactly what was uploaded', async () => {
    const sent = jpeg(300_000)
    expect((await upload('hero', sent)).status).toBe(302)
    const src = (await home()).match(/src="(\/photo\/hero\?v=\d+)"/)![1]!
    const res = await get(src)
    expect(res.headers.get('content-type')).toBe('image/jpeg')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(sent)
  })
  it('refuses what is not a photo, and what is too big', async () => {
    expect((await upload('hero', new TextEncoder().encode('<script>alert(1)</script>'))).status).toBe(400)
    expect((await upload('hero', jpeg(500_000))).status).toBe(400)
    expect((await get('/photo/hero')).status).toBe(404)
  })
  it('knows only the places the site has', async () => {
    expect((await upload('other', jpeg())).status).toBe(404)
  })
  it('can go back to the original', async () => {
    await upload('brows', jpeg())
    await post('/admin/photos/brows/remove', {}, owner)
    expect(await home()).toContain('src="/photos/brows.jpg"')
  })
  it('calls the gallery her work only once all of it is hers', async () => {
    for (const n of [1, 2, 3]) await upload(`gallery-${n}`, jpeg())
    expect(await home()).toContain('השראה')
    await upload('gallery-4', jpeg())
    const html = await home()
    expect(html).toContain('העבודות שלי')
    expect(html).not.toContain('השראה')
  })
  it('is for the owner only', async () => {
    const client = await signIn('client@x.com')
    expect((await upload('hero', jpeg(), client)).status).toBe(403)
    expect((await get('/admin/photos', client)).status).toBe(403)
  })
})
