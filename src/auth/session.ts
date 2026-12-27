import type { Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { normalizeEmail } from '../db/clients'
import type { App, Env, User } from '../env'
import { hmac } from './hash'

// A lost phone with a management session would expose every client, so that one is shorter.
const CLIENT_DAYS = 365
const ADMIN_DAYS = 30
const DAY = 86_400_000
const COOKIE = { httpOnly: true, secure: true, sameSite: 'Lax', path: '/' } as const

export const isAdminEmail = (env: Env, email: string) =>
  (env.ADMIN_EMAILS ?? '').split(',').map(normalizeEmail).filter(Boolean).includes(normalizeEmail(email))

export const adminEmails = (env: Env) => (env.ADMIN_EMAILS ?? '').split(',').map(normalizeEmail).filter(Boolean)

export async function startSession(c: Context<App>, email: string): Promise<void> {
  const token = crypto.randomUUID() + crypto.randomUUID()
  const days = isAdminEmail(c.env, email) ? ADMIN_DAYS : CLIENT_DAYS
  await c.env.DB.prepare('INSERT INTO sessions (token_hash, email, expires_ms) VALUES (?, ?, ?)')
    .bind(await hmac(c.env.SESSION_SECRET, `session:${token}`), normalizeEmail(email), Date.now() + days * DAY)
    .run()
  setCookie(c, 'sid', token, { ...COOKIE, maxAge: days * 86_400 })
}

export async function endSession(c: Context<App>): Promise<void> {
  const token = getCookie(c, 'sid')
  if (token) {
    await c.env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(await hmac(c.env.SESSION_SECRET, `session:${token}`)).run()
  }
  deleteCookie(c, 'sid', COOKIE)
}

export async function currentUser(c: Context<App>): Promise<User | null> {
  const token = getCookie(c, 'sid')
  if (!token) return null
  const hash = await hmac(c.env.SESSION_SECRET, `session:${token}`)
  const now = Date.now()
  const row = await c.env.DB.prepare('SELECT email, expires_ms FROM sessions WHERE token_hash = ? AND expires_ms > ?')
    .bind(hash, now)
    .first<{ email: string; expires_ms: number }>()
  if (!row) return null
  const isAdmin = isAdminEmail(c.env, row.email)
  // Management counts its days from the last visit. Renewed once a day at most, to save writes.
  if (isAdmin && row.expires_ms < now + (ADMIN_DAYS - 1) * DAY) {
    await c.env.DB.prepare('UPDATE sessions SET expires_ms = ? WHERE token_hash = ?').bind(now + ADMIN_DAYS * DAY, hash).run()
    setCookie(c, 'sid', token, { ...COOKIE, maxAge: ADMIN_DAYS * 86_400 })
  }
  return { email: row.email, isAdmin }
}
