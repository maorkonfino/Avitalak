import { createMiddleware } from 'hono/factory'
import type { App } from '../env'
import { currentUser } from './session'

/** Forms must be posted from the site itself. */
export const sameOrigin = createMiddleware<App>(async (c, next) => {
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD' && c.req.header('origin') !== new URL(c.req.url).origin) {
    return c.text('Forbidden', 403)
  }
  await next()
})

export const withUser = createMiddleware<App>(async (c, next) => {
  c.set('user', await currentUser(c))
  await next()
})

const toLogin = (path: string) => `/login?next=${encodeURIComponent(path)}`

export const requireUser = createMiddleware<App>(async (c, next) => {
  if (!c.get('user')) return c.redirect(toLogin(c.req.path))
  await next()
})

export const requireAdmin = createMiddleware<App>(async (c, next) => {
  const user = c.get('user')
  if (!user) return c.redirect(toLogin(c.req.path))
  if (!user.isAdmin) return c.text('Forbidden', 403)
  await next()
})
