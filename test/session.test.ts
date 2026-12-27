import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { get, signIn, wipe } from './helpers'

const DAY = 86_400_000

beforeEach(wipe)

const expiry = async () => (await env.DB.prepare('SELECT expires_ms FROM sessions').first<{ expires_ms: number }>())!.expires_ms
const age = (days: number) => env.DB.prepare('UPDATE sessions SET expires_ms = expires_ms - ?').bind(days * DAY).run()

describe('staying signed in to management', () => {
  it('counts the 30 days from the last visit, renewing the cookie too', async () => {
    const cookie = await signIn('owner@example.com')
    await age(20)
    const res = await get('/admin', cookie)
    expect(res.status).toBe(200)
    expect(res.headers.get('set-cookie')).toContain(`Max-Age=${30 * 86_400}`)
    expect(await expiry()).toBeGreaterThan(Date.now() + 29 * DAY)
  })
  it('writes nothing on further visits the same day', async () => {
    const cookie = await signIn('owner@example.com')
    const res = await get('/admin', cookie)
    expect(res.headers.get('set-cookie')).toBeNull()
  })
  it('does not revive a session left unused for 30 days', async () => {
    const cookie = await signIn('owner@example.com')
    await age(31)
    expect((await get('/admin', cookie)).status).toBe(302)
  })
  it('leaves a client as before', async () => {
    const cookie = await signIn('client@x.com')
    await age(100)
    const before = await expiry()
    await get('/account', cookie)
    expect(await expiry()).toBe(before)
  })
})
