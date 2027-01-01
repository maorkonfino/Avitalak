import { Hono, type Context } from 'hono'
import { forClient, isVisit } from '../db/appointments'
import { createClient, getClient, getClientByEmail, normalizeEmail, type Client } from '../db/clients'
import type { App } from '../env'
import { parseClientsCsv, type ImportedClient } from '../lib/csv'
import { price, waLink, priceOf } from '../lib/text'
import { formatHe, toLocal } from '../lib/time'
import { readForm, validEmail, validName, validPhone } from '../pages/forms'
import { AdminLayout, NoteForm, shortDate } from './layout'

export const clientAdmin = new Hono<App>()

const MAX_IMPORT = 2000
const digits = (phone: string) => phone.replace(/\D/g, '').replace(/^972/, '0')

const day = (ms: number) => shortDate(toLocal(ms).date)
const STATUS = { booked: '', cancelled: 'בוטל', done: '', no_show: 'לא הגיעה' }

clientAdmin.get('/admin/clients', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 60)
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  const { results } = await c.env.DB.prepare(
    `SELECT c.*,
       (SELECT max(start_ms) FROM appointments a WHERE a.client_id = c.id AND (a.status = 'done' OR (a.status = 'booked' AND a.end_ms <= ?3))) AS last_ms,
       (SELECT min(start_ms) FROM appointments a WHERE a.client_id = c.id AND a.status = 'booked' AND a.end_ms > ?3) AS next_ms
     FROM clients c
     WHERE ?1 = '' OR name LIKE ?2 ESCAPE '\\' OR email LIKE ?2 ESCAPE '\\' OR replace(phone,'-','') LIKE ?2 ESCAPE '\\'
     ORDER BY name LIMIT 200`,
  )
    .bind(q, like, Date.now())
    .all<Client & { last_ms: number | null; next_ms: number | null }>()
  return c.html(
    <AdminLayout title="לקוחות" user={c.get('user')} notice={c.req.query('notice')}>
      <form method="get" action="/admin/clients" class="search">
        <input type="search" name="q" value={q} placeholder="שם, טלפון או דוא&quot;ל" aria-label="חיפוש" autocomplete="off" />
      </form>
      <div class="split">
        <a class="button" href="/admin/clients/new">+ לקוחה חדשה</a>
      </div>
      {/* search.js swaps this for the answer to what is typed. */}
      <div id="results">
      <ul class="list">
        {results.map((x) => (
          <li>
            <a href={`/admin/clients/${x.id}`}><strong>{x.name}</strong></a>{x.phone && <> · <bdi>{x.phone}</bdi></>}
            {x.email && <div class="email"><bdi>{x.email}</bdi></div>}
            <div class="muted">
              {x.last_ms ? `ביקור אחרון ${day(x.last_ms)}` : 'עוד לא ביקרה'}
              {x.next_ms && ` · התור הבא ${day(x.next_ms)}`}
            </div>
          </li>
        ))}
      </ul>
      {results.length === 200 && <p class="muted">מוצגות 200 הראשונות. חפשי כדי לצמצם.</p>}
      {results.length === 0 && <p class="muted">לא נמצאו לקוחות.</p>}
      </div>
      <script src="/search.js" defer />
    </AdminLayout>,
  )
})

function NewPage({ user, error, values }: { user: App['Variables']['user']; error?: string; values: { name: string; phone: string; email: string } }) {
  return (
    <AdminLayout title="לקוחות" user={user} error={error}>
      <section class="panel">
        <h2>לקוחה חדשה</h2>
        <form method="post" action="/admin/clients">
          <label>שם<input name="name" value={values.name} required maxlength={80} /></label>
          <label>טלפון<input name="phone" type="tel" value={values.phone} required /></label>
          <label>דוא"ל (לא חובה)<input name="email" type="email" value={values.email} /></label>
          <button>הוספה</button>
        </form>
      </section>
    </AdminLayout>
  )
}

clientAdmin.get('/admin/clients/new', (c) => c.html(<NewPage user={c.get('user')} values={{ name: '', phone: '', email: '' }} />))

clientAdmin.post('/admin/clients', async (c) => {
  const f = await readForm(c)
  const values = { name: f('name'), phone: f('phone').slice(0, 20), email: normalizeEmail(f('email')) }
  const fail = (error: string) => c.html(<NewPage user={c.get('user')} values={values} error={error} />, 400)
  if (!validName(values.name) || !validPhone(values.phone) || (values.email && !validEmail(values.email))) {
    return fail('בדקי את השם, הטלפון והדוא״ל.')
  }
  const { results } = await c.env.DB.prepare('SELECT name, phone, email FROM clients').all<{ name: string; phone: string; email: string | null }>()
  const taken = results.find((r) => digits(r.phone) === digits(values.phone) || (values.email && r.email === values.email))
  if (taken) return fail(`הפרטים כבר שייכים ל${taken.name}.`)
  const client = await createClient(c.env.DB, values)
  return c.redirect(`/admin/clients/${client.id}?saved=1`)
})

function ImportPage({ user, error }: { user: App['Variables']['user']; error?: string }) {
  return (
    <AdminLayout title="לקוחות" user={user} error={error}>
      <section class="panel">
        <h2>ייבוא לקוחות מ-Wix</h2>
        <p>ב-Wix: אנשי קשר ← ייצוא ← CSV. אפשר להעלות את הקובץ או להדביק את תוכנו.</p>
        <p class="muted">לקוחות קיימים (לפי דוא"ל או טלפון) לא משתנים. אישור לדיוור נקלט רק אם הקובץ מציין שהלקוחה מנויה.</p>
        <form method="post" action="/admin/clients/import" enctype="multipart/form-data">
          <label>קובץ<input type="file" name="file" accept=".csv,text/csv" /></label>
          <label>או הדבקה<textarea name="csv" dir="ltr"></textarea></label>
          <button>ייבוא</button>
        </form>
      </section>
    </AdminLayout>
  )
}

clientAdmin.get('/admin/clients/import', (c) => c.html(<ImportPage user={c.get('user')} />))

clientAdmin.post('/admin/clients/import', async (c) => {
  const body = await c.req.parseBody()
  const file = body.file
  const text = file instanceof File && file.size ? await file.text() : String(body.csv ?? '')
  const parsed = parseClientsCsv(text)
  if (!parsed.length) return c.html(<ImportPage user={c.get('user')} error="לא זוהו עמודות של שם ודוא״ל או טלפון." />, 400)
  if (parsed.length > MAX_IMPORT) return c.html(<ImportPage user={c.get('user')} error={`עד ${MAX_IMPORT} שורות בכל פעם.`} />, 400)

  const { results } = await c.env.DB.prepare('SELECT email, phone FROM clients').all<{ email: string | null; phone: string }>()
  const emails = new Set(results.map((r) => r.email).filter(Boolean))
  const phones = new Set(results.map((r) => digits(r.phone)).filter(Boolean))
  const fresh: ImportedClient[] = []
  for (const row of parsed) {
    const email = validEmail(row.email) ? row.email : ''
    const phone = digits(row.phone)
    // Email decides first; the phone only when there is no new address to tell them apart.
    if (email ? emails.has(email) : phones.has(phone)) continue
    if (email && phones.has(phone)) continue
    if (email) emails.add(email)
    if (phone) phones.add(phone)
    fresh.push({ ...row, email })
  }
  await c.env.DB.prepare(
    `INSERT OR IGNORE INTO clients (name, phone, email, marketing_opt_in, created_at)
     SELECT value ->> 'name', value ->> 'phone', nullif(value ->> 'email', ''), value ->> 'optIn', ?2 FROM json_each(?1)`,
  )
    .bind(JSON.stringify(fresh), Date.now())
    .run()
  const notice = `נוספו ${fresh.length} לקוחות. ${parsed.length - fresh.length} כבר היו קיימות.`
  return c.redirect(`/admin/clients?notice=${encodeURIComponent(notice)}`)
})

async function detail(c: Context<App>, error?: string, status: 200 | 400 = 200) {
  const client = await getClient(c.env.DB, Number(c.req.param('id')))
  if (!client) return c.notFound()
  const history = await forClient(c.env.DB, client.id)
  const now = Date.now()
  const visits = history.filter((a) => isVisit(a, now))
  const next = history.filter((a) => a.status === 'booked' && a.end_ms > now).at(-1)
  return c.html(
    <AdminLayout title="לקוחות" user={c.get('user')} error={error} notice={c.req.query('saved') ? 'נשמר.' : undefined}>
      <section class="panel wide">
        <h2 class="center">{client.name}</h2>
        <div class="facts">
          <p>
            {visits.length === 1 ? 'ביקור אחד' : `${visits.length} ביקורים`} · {price(visits.reduce((sum, a) => sum + a.price_ils, 0))}
            {visits[0] && ` · אחרון ${day(visits[0].start_ms)}`}
          </p>
          {client.permanent === 1 && <p><strong>לקוחה קבועה</strong></p>}
          {next && <p><strong>התור הבא:</strong> {formatHe(next.start_ms)} · {next.treatment_name}</p>}
          {client.phone && <p><bdi>{client.phone}</bdi></p>}
          {client.email && <p class="email"><bdi>{client.email}</bdi></p>}
          {client.notes && <p class="pre">{client.notes}</p>}
          {client.consent_ms && <p class="muted">ענתה על קבלת מבצעים ב-{day(client.consent_ms)}: {client.marketing_opt_in || client.sms_opt_in ? 'אישרה' : 'לא אישרה'}</p>}
        </div>
        <div class="split">
          {client.phone && <a class="button" href={waLink(client.phone, `היי ${client.name}, `)}>וואטסאפ</a>}
          {client.phone && <a class="button ghost" href={`tel:${client.phone}`}>חיוג</a>}
          {client.email && <a class="button ghost" href={`/admin/messages?client=${client.id}`}>שליחת מייל</a>}
        </div>
        <h2>היסטוריית טיפולים</h2>
        {history.length === 0 && <p class="muted">אין עדיין תורים.</p>}
        <ul class="history">
          {history.map((a) => (
            <li class={a.status === 'cancelled' ? 'cancelled' : ''}>
              <div class="line">
                <span><a href={`/admin/appointments/${a.id}`}>{day(a.start_ms)}</a> · {a.treatment_name}</span>
                <span>{STATUS[a.status] || priceOf(a)}</span>
              </div>
              {a.note && <p class="pre">{a.note}</p>}
              {a.status !== 'cancelled' && (
                <details>
                  <summary>{a.note ? 'עריכת ההערה' : 'הוספת הערה'}</summary>
                  <NoteForm id={a.id} note={a.note} back="client" />
                </details>
              )}
            </li>
          ))}
        </ul>
        <details class="action" open={!!error}>
          <summary class="button ghost">עריכת פרטים</summary>
          <form method="post" action={`/admin/clients/${client.id}`}>
            <label>שם<input name="name" value={client.name} required maxlength={80} /></label>
            <label>טלפון<input name="phone" type="tel" value={client.phone} /></label>
            <label>דוא"ל<input name="email" type="email" value={client.email ?? ''} /></label>
            <label>הערות (בלי מידע רפואי)<textarea name="notes" maxlength={2000}>{client.notes}</textarea></label>
            <label class="check"><input type="checkbox" name="permanent" checked={client.permanent === 1} />לקוחה קבועה</label>
            <label class="check"><input type="checkbox" name="optin" checked={client.marketing_opt_in === 1} />מאשרת קבלת מבצעים</label>
            <label class="check"><input type="checkbox" name="smsOptin" checked={client.sms_opt_in === 1} />מאשרת קבלת מבצעים ב-SMS</label>
            <button>שמירה</button>
          </form>
        </details>
        <details class="action">
          <summary class="button danger">מחיקת הלקוחה</summary>
          <p>המחיקה מסירה את הפרטים ואת כל היסטוריית התורים, ואי אפשר לבטל אותה.</p>
          <form method="post" action={`/admin/clients/${client.id}/delete`}><button class="danger">מחיקה לצמיתות</button></form>
        </details>
      </section>
    </AdminLayout>,
    status,
  )
}

clientAdmin.get('/admin/clients/:id', (c) => detail(c))

clientAdmin.post('/admin/clients/:id', async (c) => {
  const id = Number(c.req.param('id'))
  const f = await readForm(c)
  const email = normalizeEmail(f('email'))
  if (!validName(f('name')) || (email && !validEmail(email))) return detail(c, 'בדקי את השם והדוא״ל.', 400)
  const other = email ? await getClientByEmail(c.env.DB, email) : null
  if (other && other.id !== id) return detail(c, `הכתובת כבר שייכת ל${other.name}.`, 400)
  await c.env.DB.prepare('UPDATE clients SET name = ?, phone = ?, email = ?, notes = ?, marketing_opt_in = ?, sms_opt_in = ?, permanent = ? WHERE id = ?')
    .bind(f('name'), f('phone').slice(0, 20), email || null, f('notes').slice(0, 2000), f('optin') === 'on' ? 1 : 0, f('smsOptin') === 'on' ? 1 : 0, f('permanent') === 'on' ? 1 : 0, id)
    .run()
  return c.redirect(`/admin/clients/${id}?saved=1`)
})

clientAdmin.post('/admin/clients/:id/delete', async (c) => {
  const id = Number(c.req.param('id'))
  const client = await getClient(c.env.DB, id)
  if (!client) return c.notFound()
  await c.env.DB.batch([
    // Their name and phone have to leave her calendar too.
    c.env.DB.prepare(
      'INSERT OR IGNORE INTO calendar_removals SELECT id FROM appointments WHERE client_id = ? AND gcal_ms IS NOT NULL',
    ).bind(id),
    c.env.DB.prepare('DELETE FROM appointments WHERE client_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM waitlist WHERE client_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM activity WHERE client_id = ?').bind(id),
    c.env.DB.prepare('DELETE FROM outbox WHERE to_email = ?').bind(client.email ?? ''),
    c.env.DB.prepare('DELETE FROM sessions WHERE email = ?').bind(client.email ?? ''),
    c.env.DB.prepare('DELETE FROM clients WHERE id = ?').bind(id),
  ])
  return c.redirect(`/admin/clients?notice=${encodeURIComponent('הלקוחה נמחקה.')}`)
})
