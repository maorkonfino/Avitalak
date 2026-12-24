import type { Context } from 'hono'
import type { App } from '../env'

export async function readForm(c: Context<App>): Promise<(name: string) => string> {
  const body = await c.req.parseBody()
  return (name) => (typeof body[name] === 'string' ? (body[name] as string).trim() : '')
}

export const validEmail = (v: string) => v.length <= 120 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)
export const validPhone = (v: string) => /^[0-9+\-\s()]{7,20}$/.test(v) && v.replace(/\D/g, '').length >= 7
export const validName = (v: string) => v.length >= 1 && v.length <= 80
export const validDate = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) && new Date(`${v}T00:00:00Z`).toISOString().startsWith(v)

/** Only paths on this site, so sign-in cannot be used to send someone elsewhere. */
export const localPath = (v: string) => (/^\/(?![/\\])[\w\-./?=&%]*$/.test(v) ? v : '/account')

export const clientIp = (c: Context<App>) => c.req.header('cf-connecting-ip') ?? 'local'
