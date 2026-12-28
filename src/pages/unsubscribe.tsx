import { Hono } from 'hono'
import type { App } from '../env'
import { Layout } from './layout'

export const unsubscribe = new Hono<App>()

// Opening the link only asks; mail scanners that follow links must not unsubscribe anyone.
unsubscribe.get('/unsubscribe/:token', (c) =>
  c.html(
    <Layout title="הסרה מרשימת התפוצה" user={c.get('user')}>
      <section class="panel center">
        <h1>הסרה מרשימת התפוצה</h1>
        <p>הודעות על התורים שלך ימשיכו להגיע.</p>
        <form method="post" action={`/unsubscribe/${c.req.param('token')}`}><button>להסיר אותי</button></form>
      </section>
    </Layout>,
  ),
)

unsubscribe.post('/unsubscribe/:token', async (c) => {
  await c.env.DB.prepare('UPDATE clients SET marketing_opt_in = 0, sms_opt_in = 0, unsubscribed = 1 WHERE unsub_token = ?').bind(c.req.param('token')).run()
  return c.html(
    <Layout title="הוסרת" user={c.get('user')}>
      <p class="notice center" role="status">הוסרת מרשימת התפוצה.</p>
    </Layout>,
  )
})
