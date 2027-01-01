import { get, signIn } from './helpers'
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
  it('gives a shared link a name, a line about her and her main picture', async () => {
    const { html } = await page('/')
    expect(html).toContain('property="og:title" content="אביטל אברמוב קונפינו')
    expect(html).toContain('property="og:description"')
    expect(html).toContain('property="og:image" content="https://avitalak.co.il/share-image"')
    const image = () => app.request('/share-image', {}, env)
    expect((await image()).headers.get('location')).toBe('/photos/hero.jpg')
    await env.DB.exec("INSERT INTO photos (slot, type, data, updated_at) VALUES ('hero','image/jpeg',x'00',7)")
    expect((await image()).headers.get('location')).toBe('/photo/hero?v=7')
    await env.DB.exec("UPDATE photos SET type = '' WHERE slot = 'hero'")
    expect((await image()).headers.get('location')).toBe('/app-512.png')
    await env.DB.exec("DELETE FROM photos")
  })
  it('puts the sign-in icon first in the header, which is the right-hand side in Hebrew', async () => {
    const { html } = await page('/')
    expect(html).toMatch(/<header[^>]*><a class="account signin" href="\/login" aria-label="להתחברות">/)
    expect(html).not.toContain('>דף בית<')
  })
  it('opens with a headline and buttons to book and to WhatsApp', async () => {
    const hero = (await page('/')).html.match(/<section class="hero">.*?<\/section>/s)![0]
    expect(hero).toContain('<h1>״כשהיופי טבעי לך״<br/>אביטל- הקוסמת האישית שלך</h1>')
    expect(hero).not.toContain('אביטל אברמוב קונפינו · עלי זהב')
    expect((await page('/')).html).toMatch(/<footer><img[^>]*\/><p>אביטל אברמוב קונפינו · עלי זהב<\/p>/)
    expect(hero).toContain('href="#book"')
    expect(hero).toContain('https://wa.me/972546714655')
  })
  it('shows one treatment group at a time, starting with brows, and links onward', async () => {
    const { html } = await page('/')
    expect(html).toMatch(/id="cat-brows" checked/)
    expect(html).not.toContain('id="cat-all"')
    expect(html).not.toContain('class="card')
    expect(html).toContain('href="/about"')
    expect(html).toContain('href="/courses"')
  })
  it('fills the page with photos, without presenting stock ones as her work', async () => {
    const { html } = await page('/')
    for (const name of ['hero', 'brows', 'lashes', 'nails', 'gallery-1', 'gallery-4']) expect(html).toContain(`/photos/${name}.jpg`)
    expect(html).not.toContain('העבודות שלי')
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

describe('asking customers to sign in', () => {
  it('says so in words to whoever is signed out, and not to whoever is in', async () => {
    const out = await (await get('/')).text()
    expect(out).toMatch(/<a class="account signin" href="\/login"[^>]*>.*?<span>התחברות<\/span><\/a>/s)
    expect(out).toContain('כבר לקוחה שלי?')
    const signedIn = await (await get('/', await signIn('dana@x.com'))).text()
    expect(signedIn).not.toContain('signin')
    expect(signedIn).not.toContain('כבר לקוחה שלי?')
  })
})
