import { describe, expect, it } from 'vitest'
import { get, signIn } from './helpers'

describe('saving the site as an app', () => {
  it('gives visitors the site, opening on the home page', async () => {
    const html = await (await get('/')).text()
    expect(html).toContain('<link rel="manifest" href="/app.webmanifest"')
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png"')
  })

  it('gives her an app of her own from management', async () => {
    const html = await (await get('/admin', await signIn('owner@example.com'))).text()
    expect(html).toContain('<link rel="manifest" href="/admin.webmanifest"')
    expect(html).toContain('content="ניהול"')
  })
})
