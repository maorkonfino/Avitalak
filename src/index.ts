import { Hono } from 'hono'
import { admin } from './admin'
import { sameOrigin, withUser } from './auth/guard'
import { pushEvents } from './calendar/events'
import { calendarConnected, syncBusy } from './calendar/google'
import type { App, Env } from './env'
import { cleanUp, queueFollowUps, queueReminders, queueUnapproved } from './mail/jobs'
import { flush } from './mail/outbox'
import { flushSms } from './mail/sms'
import { account } from './pages/account'
import { booking } from './pages/booking'
import { confirm } from './pages/confirm'
import { gmailConnect } from './pages/gmail'
import { publicPages } from './pages/public'
import { unsubscribe } from './pages/unsubscribe'

export const app = new Hono<App>()

// One address, because a sign-in is remembered per address and the links in her messages use SITE_URL.
app.use(async (c, next) => {
  const url = new URL(c.req.url)
  const site = new URL(c.env.SITE_URL)
  const elsewhere =
    url.host === `www.${site.host}` || url.host.endsWith('.workers.dev') || (url.host === site.host && url.protocol !== site.protocol)
  // Only pages being opened: a form posted from an old tab still goes through where it is.
  if (elsewhere && (c.req.method === 'GET' || c.req.method === 'HEAD')) return c.redirect(site.origin + url.pathname + url.search, 301)
  await next()
})
app.use(sameOrigin, withUser)
// Whatever a form changed reaches her calendar right after the answer; the timed job retries what did not.
app.use(async (c, next) => {
  await next()
  if (c.req.method !== 'POST' || !calendarConnected(c.env)) return
  try {
    c.executionCtx.waitUntil(pushEvents(c.env))
  } catch {
    // No execution context (tests).
  }
})
app.route('/', publicPages)
app.route('/', booking)
app.route('/', account)
app.route('/', admin)
app.route('/', unsubscribe)
app.route('/', confirm)
app.route('/', gmailConnect)

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env) {
    await syncBusy(env, Date.now())
    await pushEvents(env)
    await queueReminders(env, event.scheduledTime)
    await queueUnapproved(env, event.scheduledTime)
    await queueFollowUps(env, event.scheduledTime)
    await flush(env, Date.now())
    await flushSms(env, Date.now())
    await cleanUp(env, Date.now())
  },
}
