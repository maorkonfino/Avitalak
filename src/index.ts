import { Hono } from 'hono'
import { sameOrigin, withUser } from './auth/guard'
import type { App } from './env'
import { publicPages } from './pages/public'

export const app = new Hono<App>()

app.use(sameOrigin, withUser)
app.route('/', publicPages)

export default { fetch: app.fetch }
