import { Hono } from 'hono'
import { requireAdmin } from '../auth/guard'
import type { App } from '../env'
import { calendar } from './calendar'
import { hoursAdmin } from './hours'
import { treatmentAdmin } from './treatments'

export const admin = new Hono<App>()

// One gate for every management page and action.
admin.use('/admin', requireAdmin)
admin.use('/admin/*', requireAdmin)
admin.route('/', calendar)
admin.route('/', treatmentAdmin)
admin.route('/', hoursAdmin)
