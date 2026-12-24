import { env } from 'cloudflare:test'
import { Hono } from 'hono'
import { beforeEach, describe, expect, it } from 'vitest'
import { requestCode, verifyCode } from '../src/auth/codes'
import { requireAdmin, sameOrigin, withUser } from '../src/auth/guard'
import { startSession } from '../src/auth/session'
import type { App } from '../src/env'
import { flush } from '../src/mail/outbox'

const NOW = Date.UTC(2027, 0, 10, 8, 0)
const codeFor = async (email: string) => {
  const row = await env.DB.prepare('SELECT body FROM outbox WHERE to_email = ? ORDER BY id DESC').bind(email).first<{ body: string }>()
  return row!.body.match(/\d{6}/)![0]
}
beforeEach(async () => {
  await env.DB.exec('DELETE FROM codes')
  await env.DB.exec('DELETE FROM outbox')
  await env.DB.exec('DELETE FROM sessions')
})

describe('sign-in codes', () => {
  it('accepts the right code once, whatever the typing of the address', async () => {
    await requestCode(env, ' Dana@X.com ', 'ip', NOW)
    const code = await codeFor('dana@x.com')
    expect(await verifyCode(env, 'DANA@x.com', code, NOW)).toBe(true)
    expect(await verifyCode(env, 'dana@x.com', code, NOW)).toBe(false)
  })
  it('stops accepting after 5 wrong attempts', async () => {
    await requestCode(env, 'a@x.com', 'ip', NOW)
    const code = await codeFor('a@x.com')
    const wrong = code === '000000' ? '111111' : '000000'
    for (let i = 0; i < 5; i++) expect(await verifyCode(env, 'a@x.com', wrong, NOW)).toBe(false)
    expect(await verifyCode(env, 'a@x.com', code, NOW)).toBe(false)
  })
  it('expires after 10 minutes', async () => {
    await requestCode(env, 'a@x.com', 'ip', NOW)
    expect(await verifyCode(env, 'a@x.com', await codeFor('a@x.com'), NOW + 11 * 60_000)).toBe(false)
  })
  it('allows one code a minute and 5 an hour per address', async () => {
    expect(await requestCode(env, 'a@x.com', 'ip', NOW)).toEqual({ ok: true })
    expect(await requestCode(env, 'a@x.com', 'ip', NOW + 30_000)).toEqual({ ok: false, reason: 'wait' })
    for (let i = 1; i < 5; i++) await requestCode(env, 'a@x.com', 'ip', NOW + i * 61_000)
    expect(await requestCode(env, 'a@x.com', 'ip', NOW + 6 * 61_000)).toEqual({ ok: false, reason: 'limit' })
  })
  it('limits one network address to 10 an hour', async () => {
    for (let i = 0; i < 10; i++) await requestCode(env, `${i}@x.com`, 'same', NOW)
    expect(await requestCode(env, 'z@x.com', 'same', NOW)).toEqual({ ok: false, reason: 'limit' })
  })
  it('never uses more than 60 of the daily emails on codes', async () => {
    for (let i = 0; i < 60; i++) await requestCode(env, `${i}@x.com`, `ip${i}`, NOW)
    expect(await requestCode(env, 'z@x.com', 'ip-z', NOW)).toEqual({ ok: false, reason: 'limit' })
  })
  it('keeps no readable code once the email has gone', async () => {
    await requestCode(env, 'a@x.com', 'ip', NOW)
    await flush(env, NOW)
    expect((await env.DB.prepare('SELECT body FROM outbox').first<{ body: string }>())!.body).toBe('')
  })
})

const probe = new Hono<App>()
probe.use(sameOrigin, withUser)
probe.get('/login-as', async (c) => {
  await startSession(c, c.req.query('email')!)
  return c.text('ok')
})
probe.get('/secret', requireAdmin, (c) => c.text('secret'))
probe.post('/write', (c) => c.text('written'))

const cookieFor = async (email: string) => {
  const res = await probe.request(`/login-as?email=${email}`, {}, env)
  return res.headers.get('set-cookie')!
}

describe('access control', () => {
  it('sends visitors to sign in', async () => {
    const res = await probe.request('/secret', {}, env)
    expect(res.status).toBe(302)
    expect(res.headers.get('location')).toContain('/login')
  })
  it('refuses a signed-in client', async () => {
    const cookie = await cookieFor('client@x.com')
    expect((await probe.request('/secret', { headers: { cookie } }, env)).status).toBe(403)
  })
  it('lets the owner in, in any letter case, with a protected cookie', async () => {
    const cookie = await cookieFor('Owner@Example.com')
    expect(cookie).toMatch(/HttpOnly/)
    expect(cookie).toMatch(/Secure/)
    expect(cookie).toMatch(/SameSite=Lax/)
    expect((await probe.request('/secret', { headers: { cookie } }, env)).status).toBe(200)
  })
  it('keeps a client signed in for a year and the owner for 30 days', async () => {
    expect(await cookieFor('client@x.com')).toContain(`Max-Age=${365 * 86_400}`)
    expect(await cookieFor('owner@example.com')).toContain(`Max-Age=${30 * 86_400}`)
  })
  it('rejects a cookie that was never issued', async () => {
    const res = await probe.request('/secret', { headers: { cookie: 'sid=made-up' } }, env)
    expect(res.status).toBe(302)
  })
  it.each([[{}], [{ origin: 'https://evil.example' }]])('rejects a write with headers %o', async (headers) => {
    expect((await probe.request('/write', { method: 'POST', headers }, env)).status).toBe(403)
  })
  it('accepts a write from the site itself', async () => {
    const res = await probe.request('/write', { method: 'POST', headers: { origin: 'http://localhost' } }, env)
    expect(res.status).toBe(200)
  })
})
