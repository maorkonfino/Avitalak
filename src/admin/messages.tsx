import { Hono, type Context } from 'hono'
import { getClient } from '../db/clients'
import type { App } from '../env'
import { sendSoon } from '../mail/jobs'
import { enqueue } from '../mail/outbox'
import { DEFAULT_TEMPLATES, fill, getTemplate, type TemplateKey } from '../mail/templates'
import { readForm } from '../pages/forms'
import { AdminLayout } from './layout'

export const messageAdmin = new Hono<App>()

async function page(c: Context<App>, opts: { error?: string; status?: 400 } = {}) {
  const client = c.req.query('client') ? await getClient(c.env.DB, Number(c.req.query('client'))) : null
  const stats = (await c.env.DB.prepare(
    `SELECT
       (SELECT count(*) FROM clients WHERE marketing_opt_in = 1 AND email IS NOT NULL) AS subscribers,
       (SELECT count(*) FROM outbox WHERE status = 'queued') AS queued,
       (SELECT count(*) FROM outbox WHERE status = 'sent' AND sent_ms >= ?1) AS today`,
  )
    .bind(Date.now() - (Date.now() % 86_400_000))
    .first<{ subscribers: number; queued: number; today: number }>())!
  const failed = (await c.env.DB.prepare(`SELECT to_email, subject, error FROM outbox WHERE status = 'failed' ORDER BY id DESC LIMIT 20`)
    .all<{ to_email: string; subject: string; error: string }>()).results
  const keys = Object.keys(DEFAULT_TEMPLATES) as TemplateKey[]
  const texts = await Promise.all(keys.map((k) => getTemplate(c.env.DB, k)))
  return c.html(
    <AdminLayout title="הודעות" user={c.get('user')} error={opts.error} notice={c.req.query('notice')}>
      <p class="muted">נשלחו היום {stats.today} מתוך 100. ממתינות בתור: {stats.queued}.</p>
      <section class="panel">
        <h2>הודעה חדשה</h2>
        <form method="post" action="/admin/messages">
          <input type="hidden" name="to" value={client ? String(client.id) : 'all'} />
          <p>אל: <strong>{client ? client.name : `כל מי שאישרה מבצעים (${stats.subscribers})`}</strong></p>
          {!client && <p class="muted">לשליחה ללקוחה אחת, היכנסי לכרטיס שלה. מעל 40 הודעות ביום, השאר יישלחו למחרת.</p>}
          <label>נושא<input name="subject" required maxlength={150} /></label>
          <label>תוכן ({'{{name}}'} יוחלף בשם)<textarea name="body" required maxlength={4000}></textarea></label>
          <button>שליחה</button>
        </form>
      </section>
      {failed.length > 0 && (
        <section>
          <h2>הודעות שנכשלו</h2>
          <ul class="list">{failed.map((m) => <li><bdi>{m.to_email}</bdi> · {m.subject}<div class="muted" dir="ltr">{m.error}</div></li>)}</ul>
          <form method="post" action="/admin/messages/retry"><button class="ghost">לנסות שוב</button></form>
        </section>
      )}
      <section class="panel">
        <h2>הטקסטים האוטומטיים</h2>
        <p class="muted">אפשר להשתמש ב: {'{{name}} {{treatment}} {{when}} {{price}} {{link}}'}</p>
        {keys.map((key, i) => (
          <details>
            <summary>{DEFAULT_TEMPLATES[key].label}</summary>
            <form method="post" action="/admin/messages/template">
              <input type="hidden" name="key" value={key} />
              <label>נושא<input name="subject" value={texts[i]!.subject} maxlength={150} /></label>
              <label>תוכן<textarea name="body" maxlength={4000}>{texts[i]!.body}</textarea></label>
              <div class="row">
                <button>שמירה</button>
                <button class="ghost" name="reset" value="1">חזרה לנוסח המקורי</button>
              </div>
            </form>
          </details>
        ))}
      </section>
    </AdminLayout>,
    opts.status ?? 200,
  )
}

const back = (notice: string) => `/admin/messages?notice=${encodeURIComponent(notice)}`

messageAdmin.get('/admin/messages', (c) => page(c))

messageAdmin.post('/admin/messages', async (c) => {
  const f = await readForm(c)
  const subject = f('subject').slice(0, 150)
  const body = f('body').slice(0, 4000)
  if (!subject || !body) return page(c, { error: 'חסרים נושא או תוכן.', status: 400 })
  if (f('to') === 'all') {
    // One statement however many clients; each gets their own unsubscribe link.
    const { meta } = await c.env.DB.prepare(
      `INSERT INTO outbox (priority, to_email, subject, body, created_ms)
       SELECT 2, email, replace(?1, '{{name}}', name),
              replace(?2, '{{name}}', name) || char(10) || char(10) || 'להסרה מרשימת התפוצה: ' || ?3 || '/unsubscribe/' || unsub_token, ?4
       FROM clients WHERE marketing_opt_in = 1 AND email IS NOT NULL ORDER BY id`,
    )
      .bind(subject, body, c.env.SITE_URL, Date.now())
      .run()
    sendSoon(c)
    return c.redirect(back(meta.changes ? 'ההודעה בתור לשליחה.' : 'אין עדיין לקוחות שאישרו מבצעים.'))
  }
  const client = await getClient(c.env.DB, Number(f('to')))
  if (!client?.email) return page(c, { error: 'ללקוחה אין כתובת דוא״ל.', status: 400 })
  const vars = { name: client.name }
  await enqueue(c.env.DB, [{ to: client.email, priority: 1, subject: fill(subject, vars), body: fill(body, vars) }])
  sendSoon(c)
  return c.redirect(back('ההודעה בתור לשליחה.'))
})

messageAdmin.post('/admin/messages/template', async (c) => {
  const f = await readForm(c)
  const key = f('key')
  if (!(key in DEFAULT_TEMPLATES)) return c.notFound()
  if (f('reset')) await c.env.DB.prepare('DELETE FROM templates WHERE key = ?').bind(key).run()
  else {
    if (!f('subject') || !f('body')) return page(c, { error: 'חסרים נושא או תוכן.', status: 400 })
    await c.env.DB.prepare(
      'INSERT INTO templates (key, subject, body) VALUES (?1, ?2, ?3) ON CONFLICT (key) DO UPDATE SET subject = ?2, body = ?3',
    )
      .bind(key, f('subject').slice(0, 150), f('body').slice(0, 4000))
      .run()
  }
  return c.redirect(back('נשמר.'))
})

messageAdmin.post('/admin/messages/retry', async (c) => {
  await c.env.DB.prepare(`UPDATE outbox SET status = 'queued', attempts = 0 WHERE status = 'failed'`).run()
  sendSoon(c)
  return c.redirect(back('ההודעות חזרו לתור.'))
})
