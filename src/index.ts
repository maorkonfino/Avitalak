import { Hono } from 'hono'
import { admin } from './admin'
import { feeds } from './admin/system'
import { sameOrigin, withUser } from './auth/guard'
import { syncBusy } from './calendar/google'
import type { App, Env } from './env'
import { cleanUp, queueReminders } from './mail/jobs'
import { flush } from './mail/outbox'
import { account } from './pages/account'
import { booking } from './pages/booking'
import { gmailConnect } from './pages/gmail'
import { publicPages } from './pages/public'
import { unsubscribe } from './pages/unsubscribe'

export const app = new Hono<App>()

app.use(sameOrigin, withUser)
app.route('/', publicPages)
app.route('/', booking)
app.route('/', account)
app.route('/', admin)
app.route('/', feeds)
app.route('/', unsubscribe)
app.route('/', gmailConnect)

export default {
  fetch: app.fetch,
  async scheduled(event: ScheduledController, env: Env) {
    await syncBusy(env, Date.now())
    await queueReminders(env, event.scheduledTime)
    await flush(env, Date.now())
    await cleanUp(env, Date.now())
  },
}
