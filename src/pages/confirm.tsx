import { Hono, type Context } from 'hono'
import { recordAppointment } from '../db/activity'
import { getAppointment } from '../db/appointments'
import type { App } from '../env'
import { formatHe } from '../lib/time'
import { confirmToken } from '../mail/confirm'
import { Layout } from './layout'

export const confirm = new Hono<App>()

/** The appointment a link is for, while it is still booked at the time the link was sent about. */
async function fromLink(c: Context<App>) {
  const token = c.req.param('token')!
  const a = await getAppointment(c.env.DB, Number(token.split('-')[0]) || 0)
  return a && a.status === 'booked' && token === (await confirmToken(c.env, a)) ? a : null
}

const outdated = (c: Context<App>) =>
  c.html(
    <Layout title="אישור הגעה" user={c.get('user')}>
      <section class="panel center">
        <h1>הקישור כבר לא בתוקף</h1>
        <p>ייתכן שהתור שונה או בוטל.</p>
        <p><a class="button" href="/account">לתורים שלי</a></p>
      </section>
    </Layout>,
    404,
  )

// Opening the link only asks; mail scanners that follow links must not approve anything.
confirm.get('/confirm/:token', async (c) => {
  const a = await fromLink(c)
  if (!a) return outdated(c)
  return c.html(
    <Layout title="אישור הגעה" user={c.get('user')}>
      <section class="panel center">
        <h1>אישור הגעה</h1>
        <p>{a.treatment_name}<br />{formatHe(a.start_ms)}<br />{a.address}</p>
        {a.confirmed_start === a.start_ms ? (
          <p class="notice" role="status">ההגעה אושרה. נתראה!</p>
        ) : (
          <form method="post" action={`/confirm/${c.req.param('token')}`}><button>מאשרת הגעה</button></form>
        )}
      </section>
    </Layout>,
  )
})

confirm.post('/confirm/:token', async (c) => {
  const a = await fromLink(c)
  if (!a) return outdated(c)
  // updated_at stays: nothing about the appointment itself changed.
  await c.env.DB.prepare('UPDATE appointments SET confirmed_start = start_ms WHERE id = ?').bind(a.id).run()
  // Pressing an old page twice is one approval.
  if (a.confirmed_start !== a.start_ms) await recordAppointment(c.env.DB, 'approved', a.id)
  return c.redirect(`/confirm/${c.req.param('token')}`)
})
