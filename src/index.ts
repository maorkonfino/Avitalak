import { Hono } from 'hono'
import type { App } from './env'
import { publicPages } from './pages/public'

export const app = new Hono<App>()

app.route('/', publicPages)

export default { fetch: app.fetch }
