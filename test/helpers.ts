import { env } from 'cloudflare:test'
import { app } from '../src/index'

export const ORIGIN = 'http://localhost'

export function get(path: string, cookie = '') {
  return app.request(path, { headers: { cookie } }, env)
}

export function post(path: string, fields: Record<string, string>, cookie = '') {
  return app.request(
    path,
    {
      method: 'POST',
      headers: { origin: ORIGIN, cookie, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
    },
    env,
  )
}

export async function mails(where = '1') {
  const { results } = await env.DB.prepare(`SELECT * FROM outbox WHERE ${where} ORDER BY id`).all<{
    to_email: string
    subject: string
    body: string
    priority: number
  }>()
  return results
}

export const codeFor = async (email: string) =>
  (await mails(`to_email = '${email}' AND priority = 0`)).at(-1)!.body.match(/\d{6}/)![0]

/** Signs in through the real pages and returns the cookie. */
export async function signIn(email: string): Promise<string> {
  await env.DB.exec('DELETE FROM codes')
  await post('/login', { email })
  const res = await post('/login/confirm', { email, code: await codeFor(email) })
  return res.headers.get('set-cookie')!.split(';')[0]!
}

export async function wipe() {
  for (const t of ['appointments', 'waitlist', 'clients', 'outbox', 'codes', 'sessions', 'overrides', 'templates', 'calendar_busy', 'blocks', 'photos', 'gmail']) {
    await env.DB.exec(`DELETE FROM ${t}`)
  }
  await env.DB.exec(`DELETE FROM settings WHERE key LIKE 'calendar%'`)
}
