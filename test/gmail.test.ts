import { env } from 'cloudflare:test'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { app } from '../src/index'
import { enqueue, flush } from '../src/mail/outbox'
import { get, signIn, wipe } from './helpers'

const SEND_SCOPE = 'openid email https://www.googleapis.com/auth/gmail.send'

let account: { email: string; email_verified: boolean; scope: string }
let answer: number
let revoked: boolean
let sent: { auth: string; mime: string }[]
let asked: URLSearchParams[]

const b64url = (v: string) => btoa(v).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const utf8 = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))

beforeEach(async () => {
  await wipe()
  Object.assign(env, { GOOGLE_CLIENT_ID: 'client-1', GOOGLE_CLIENT_SECRET: 'secret-1' })
  account = { email: 'owner@example.com', email_verified: true, scope: SEND_SCOPE }
  answer = 200
  revoked = false
  sent = []
  asked = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token') {
      const body = new URLSearchParams(String(init.body))
      asked.push(body)
      if (body.get('grant_type') === 'refresh_token') {
        if (revoked) return Response.json({ error: 'invalid_grant' }, { status: 400 })
        return Response.json({ access_token: 'access-2' })
      }
      const claims = b64url(JSON.stringify({ email: account.email, email_verified: account.email_verified }))
      return Response.json({ access_token: 'access-1', refresh_token: 'refresh-1', scope: account.scope, id_token: `h.${claims}.s` })
    }
    if (url === 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send') {
      if (answer !== 200) return new Response('no', { status: answer })
      const raw = JSON.parse(String(init.body)).raw.replace(/-/g, '+').replace(/_/g, '/')
      sent.push({ auth: new Headers(init.headers).get('authorization')!, mime: atob(raw) })
      return Response.json({ id: 'x' })
    }
    throw new Error(`unexpected ${url}`)
  })
})
afterEach(() => {
  vi.unstubAllGlobals()
  delete env.GOOGLE_CLIENT_ID
  delete env.GOOGLE_CLIENT_SECRET
})

async function connect(opts: { state?: string } = {}) {
  const start = await get('/connect-gmail/go')
  const google = new URL(start.headers.get('location')!)
  const cookie = start.headers.get('set-cookie')!.split(';')[0]!
  const state = opts.state ?? google.searchParams.get('state')!
  const res = await app.request(`/connect-gmail/callback?code=c1&state=${state}`, { headers: { cookie } }, env)
  return { google, res }
}
const stored = () => env.DB.prepare('SELECT * FROM gmail').first<{ email: string; token: string; broken: number }>()
const queue = () => enqueue(env.DB, [{ to: 'dana@x.com', subject: 'תזכורת לתור מחר אצל אביטל בעלי זהב, נשמח לראותך', body: 'שלום דנה\nנתראה', priority: 1 }])
const status = async () => (await env.DB.prepare('SELECT status FROM outbox').first<{ status: string }>())!.status

describe('sending from her Gmail', () => {
  it('asks Google only for permission to send', async () => {
    const { google } = await connect()
    expect(google.origin + google.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
    expect(google.searchParams.get('scope')).toBe(SEND_SCOPE)
    expect(google.searchParams.get('access_type')).toBe('offline')
    expect(google.searchParams.get('redirect_uri')).toBe('http://site.test/connect-gmail/callback')
  })
  it('connects an owner without a site sign-in, keeping the key unreadable', async () => {
    const { res } = await connect()
    expect(res.status).toBe(200)
    expect(await res.text()).toContain('owner@example.com')
    const row = (await stored())!
    expect(row.email).toBe('owner@example.com')
    expect(row.token).not.toContain('refresh-1')
  })
  it.each([
    ['a stranger', { email: 'thief@x.com' }],
    ['an unverified address', { email_verified: false }],
    ['someone who left sending unticked', { scope: 'openid email' }],
  ])('does not connect %s', async (_name, change) => {
    Object.assign(account, change)
    expect((await connect()).res.status).toBe(400)
    expect(await stored()).toBeNull()
  })
  it('ignores a reply it did not ask for', async () => {
    expect((await connect({ state: 'forged' })).res.status).toBe(400)
    expect(asked).toHaveLength(0)
  })
  it('sends the queue as a proper message from her address', async () => {
    await connect()
    await queue()
    expect(await flush(env, Date.now())).toBe(1)
    const { auth, mime } = sent[0]!
    expect(auth).toBe('Bearer access-2')
    expect(asked.at(-1)!.get('refresh_token')).toBe('refresh-1')
    const [head, body] = mime.split('\r\n\r\n') as [string, string]
    expect(head).toContain('From: Avital <owner@example.com>')
    expect(head).toContain('To: dana@x.com')
    const subject = [...head.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)].map((m) => utf8(m[1]!)).join('')
    expect(subject).toBe('תזכורת לתור מחר אצל אביטל בעלי זהב, נשמח לראותך')
    for (const line of head.split('\r\n')) expect(line.length).toBeLessThanOrEqual(76)
    expect(utf8(body.replace(/\r\n/g, ''))).toBe('שלום דנה\nנתראה')
  })
  it('sends the approve button as formatted text beside the plain one', async () => {
    await connect()
    await enqueue(env.DB, [{ to: 'dana@x.com', subject: 's', body: 'שלום\nלאישור הגעה: https://x.test/confirm/1-ab', priority: 1 }])
    await flush(env, Date.now())
    const { mime } = sent[0]!
    expect(mime).toContain('multipart/alternative')
    const parts = mime.split(/--avitalak-part(?:--)?\r\n/).slice(1, 3)
    expect(parts[0]).toContain('text/plain')
    expect(parts[1]).toContain('text/html')
    expect(utf8(parts[1]!.split('\r\n\r\n')[1]!.replace(/\r\n/g, ''))).toContain('>אישור הגעה</a>')
  })
  it('keeps the message queued while Gmail is busy', async () => {
    await connect()
    await queue()
    answer = 429
    await flush(env, Date.now())
    expect(await status()).toBe('queued')
  })
  it('warns her when the permission is withdrawn, and recovers once given again', async () => {
    await connect()
    await queue()
    revoked = true
    await flush(env, Date.now())
    expect(await status()).toBe('queued')
    const owner = await signIn('owner@example.com')
    expect(await (await get('/admin', owner)).text()).toContain('/connect-gmail')
    revoked = false
    await connect()
    expect((await stored())!.broken).toBe(0)
    expect(await (await get('/admin', owner)).text()).not.toContain('/connect-gmail')
  })
  it('shows the connected address in settings', async () => {
    await connect()
    expect(await (await get('/admin/settings', await signIn('owner@example.com'))).text()).toContain('owner@example.com')
  })
  it('is off without the Google keys', async () => {
    delete env.GOOGLE_CLIENT_ID
    expect((await get('/connect-gmail/go')).status).toBe(404)
  })
})

