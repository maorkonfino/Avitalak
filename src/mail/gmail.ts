import type { Env } from '../env'
import { htmlFor } from './html'
import { RetryLater } from './resend'

/*
 * Sends from her own Gmail with the one permission to send: the site cannot read any of her mail.
 */

export const SCOPE = 'openid email https://www.googleapis.com/auth/gmail.send'
export const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send'

export const gmailConfigured = (env: Env) => !!(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET)

export type Connection = { email: string; token: string; broken: number }

export const gmailConnection = (db: D1Database) => db.prepare('SELECT email, token, broken FROM gmail').first<Connection>()

const encoder = new TextEncoder()
const toBase64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes))
const fromBase64 = (v: string) => Uint8Array.from(atob(v), (c) => c.charCodeAt(0))

async function vault(env: Env): Promise<CryptoKey> {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not set')
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`gmail:${env.SESSION_SECRET}`))
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt'])
}

export async function saveConnection(env: Env, email: string, refreshToken: string): Promise<void> {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await vault(env), encoder.encode(refreshToken))
  await env.DB.prepare(
    `INSERT INTO gmail (id, email, token) VALUES (1, ?, ?)
     ON CONFLICT (id) DO UPDATE SET email = excluded.email, token = excluded.token, broken = 0`,
  )
    .bind(email, `${toBase64(iv)}.${toBase64(new Uint8Array(sealed))}`)
    .run()
}

async function accessToken(env: Env, connection: Connection): Promise<string> {
  const [iv, sealed] = connection.token.split('.') as [string, string]
  const refresh = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: fromBase64(iv) }, await vault(env), fromBase64(sealed))
  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      refresh_token: new TextDecoder().decode(refresh),
      client_id: env.GOOGLE_CLIENT_ID!,
      client_secret: env.GOOGLE_CLIENT_SECRET!,
    }),
  })
  if (res.ok) return (await res.json<{ access_token: string }>()).access_token
  const reason = (await res.text()).slice(0, 200)
  // Withdrawn, or her password changed: nothing will work until she approves again.
  if (reason.includes('invalid_grant')) await env.DB.prepare('UPDATE gmail SET broken = 1').run()
  throw new RetryLater(`Google token ${res.status}: ${reason}`)
}

/** Header text in Hebrew, folded so no line is too long. */
function encodedWords(text: string): string {
  const chunks = ['']
  for (const char of text.replace(/[\r\n]+/g, ' ')) {
    if (encoder.encode(chunks.at(-1)! + char).length > 39) chunks.push('')
    chunks[chunks.length - 1] += char
  }
  return chunks.map((chunk) => `=?UTF-8?B?${toBase64(encoder.encode(chunk))}?=`).join('\r\n ')
}

const PART = 'avitalak-part'

/** A part's headers, an empty line and its text in base64. */
function textPart(type: string, text: string): string[] {
  const bytes = encoder.encode(text)
  let body = ''
  for (let i = 0; i < bytes.length; i += 57) body += `${toBase64(bytes.subarray(i, i + 57))}\r\n`
  return [`Content-Type: ${type}; charset=UTF-8`, 'Content-Transfer-Encoding: base64', '', body]
}

function mime(from: string, mail: { to: string; subject: string; body: string }): string {
  const html = htmlFor(mail.body)
  const plain = textPart('text/plain', mail.body)
  return [
    `From: Avital <${from}>`,
    `To: ${mail.to.replace(/[\r\n]/g, '')}`,
    `Subject: ${encodedWords(mail.subject)}`,
    'MIME-Version: 1.0',
    ...(html
      ? [`Content-Type: multipart/alternative; boundary="${PART}"`, '', `--${PART}`, ...plain, `--${PART}`, ...textPart('text/html', html), `--${PART}--`, '']
      : plain),
  ].join('\r\n')
}

/** One access token serves every message of a run. */
export function gmailSender(env: Env, connection: Connection) {
  let token: Promise<string> | undefined
  return async (mail: { to: string; subject: string; body: string }): Promise<void> => {
    token ??= accessToken(env, connection)
    const raw = btoa(mime(connection.email, mail)).replace(/\+/g, '-').replace(/\//g, '_')
    const res = await fetch(SEND_URL, {
      method: 'POST',
      headers: { authorization: `Bearer ${await token}`, 'content-type': 'application/json' },
      body: JSON.stringify({ raw }),
    })
    if (res.ok) return
    const reason = `Gmail ${res.status}: ${(await res.text()).slice(0, 200)}`
    if (res.status === 401 || res.status === 429 || res.status >= 500 || /rateLimit/i.test(reason)) throw new RetryLater(reason)
    throw new Error(reason)
  }
}
