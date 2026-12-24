import { Hono } from 'hono'
import { admin } from './admin'
import { sameOrigin, withUser } from './auth/guard'
import type { App } from './env'
import { account } from './pages/account'
import { booking } from './pages/booking'
import { publicPages } from './pages/public'

export const app = new Hono<App>()

app.use(sameOrigin, withUser)
app.route('/', publicPages)
app.route('/', booking)
app.route('/', account)
app.route('/', admin)

export default { fetch: app.fetch }
