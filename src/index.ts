import { Hono } from 'hono'
import type { Env } from './env'

export const app = new Hono<{ Bindings: Env }>()

export default { fetch: app.fetch }
