import { Hono } from 'hono'
import { requireAdmin } from '../auth/guard'
import type { App } from '../env'
import { activityAdmin } from './activity'
import { calendar } from './calendar'
import { clientAdmin } from './clients'
import { hoursAdmin } from './hours'
import { insights } from './insights'
import { messageAdmin } from './messages'
import { photoAdmin } from './photos'
import { systemAdmin } from './system'
import { treatmentAdmin } from './treatments'
import { waitlistAdmin } from './waitlist'

export const admin = new Hono<App>()

// One gate for every management page and action.
admin.use('/admin', requireAdmin)
admin.use('/admin/*', requireAdmin)
admin.route('/', calendar)
admin.route('/', treatmentAdmin)
admin.route('/', hoursAdmin)
admin.route('/', clientAdmin)
admin.route('/', messageAdmin)
admin.route('/', systemAdmin)
admin.route('/', insights)
admin.route('/', waitlistAdmin)
admin.route('/', photoAdmin)
admin.route('/', activityAdmin)
