import { beforeEach, describe, expect, it } from 'vitest'
import { get, signIn, wipe } from './helpers'

beforeEach(wipe)
const ASK = 'כדי לקבוע תור צריך להתחבר'

describe('choosing a treatment while signed out', () => {
  it('shows the treatment and asks to sign in, with no times', async () => {
    const html = await (await get('/book/3')).text()
    expect(html).toContain('הרמת גבות')
    expect(html).toContain(ASK)
    expect(html).toContain('href="/login?next=/book/3"')
    expect(html).not.toContain('name="start"')
    expect((await get('/book/3/details?start=1')).headers.get('location')).toBe('/login?next=/book/3')
  })

  it('goes on to the times once signed in', async () => {
    const html = await (await get('/book/3', await signIn('dana@x.com'))).text()
    expect(html).not.toContain(ASK)
    expect(html).toContain('name="start"')
  })

  it('is no longer a button in the header', async () => {
    expect(await (await get('/')).text()).not.toContain('<span>התחברות</span>')
  })
})
