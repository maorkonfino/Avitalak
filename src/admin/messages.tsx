import { Hono, type Context } from 'hono'
import { listAddresses } from '../db/addresses'
import type { App, Env } from '../env'
import { sendSoon } from '../mail/jobs'
import { DEFAULT_TEMPLATES, getTemplate, type TemplateKey } from '../mail/templates'
import { readForm } from '../pages/forms'
import { queueSms, SMS_MAX_LENGTH, smsConfigured, smsReport, type Delivery } from '../mail/sms'
import { formatHe } from '../lib/time'
import { AdminLayout } from './layout'

export const messageAdmin = new Hono<App>()

/* She writes {שם}; what is stored and filled in is {{name}}. */
const WORDS: [string, string][] = [['שם', 'name'], ['טיפול', 'treatment'], ['מועד', 'when'], ['מחיר', 'price'], ['קישור', 'link'], ['טלפון', 'phone'], ['אירוע', 'event'], ['כתובת', 'address']]
const toWords = (text: string) => WORDS.reduce((t, [he, key]) => t.replaceAll(`{{${key}}}`, `{${he}}`), text)
const fromWords = (text: string) => WORDS.reduce((t, [he, key]) => t.replaceAll(`{${he}}`, `{{${key}}}`), text)

const STARTERS = [
  { label: 'מבצע', subject: 'מבצע מיוחד אצל אביטל', body: 'יש לי מבצע שחבל לפספס:\n\n\nלקביעת תור: LINK\n\nאביטל' },
  { label: 'זמן לחזור', subject: 'מתגעגעת אלייך', body: 'עבר קצת זמן מהביקור האחרון שלך. אשמח לראות אותך שוב.\n\nלקביעת תור: LINK\n\nאביטל' },
  { label: 'חופשה', subject: 'עדכון על חופשה', body: 'רציתי לעדכן שאהיה בחופשה בתאריכים:\n\n\nנתראה,\nאביטל' },
]

type Recipient = { id: number; name: string; unsubscribed: number }
type Draft = { to: string; picked: number[]; greet: boolean; subject: string; body: string; via: 'both' | 'email' | 'sms' }
const VIA = { both: 'מייל ו-SMS', email: 'מייל בלבד', sms: 'SMS בלבד' } as const

/** Buttons that put a word where the cursor is, so nothing has to be typed by hand. */
const Insert = ({ words }: { words: string[] }) => (
  <div class="chips">
    {words.map((w) => <button type="button" class="chip" data-insert={`{${w}}`}>+ {w}</button>)}
  </div>
)

async function page(c: Context<App>, draft: Draft, error?: string, status: 200 | 400 = 200) {
  const sms = smsConfigured(c.env)
  const { results: clients } = await c.env.DB.prepare(
    // With SMS on, a phone is enough to reach someone.
    `SELECT id, name, unsubscribed FROM clients WHERE email IS NOT NULL OR (?1 AND phone != '') ORDER BY name LIMIT 500`,
  ).bind(sms ? 1 : 0).all<Recipient>()
  const stats = (await c.env.DB.prepare(
    `SELECT
       (SELECT count(*) FROM clients WHERE unsubscribed = 0 AND ((email IS NOT NULL AND marketing_opt_in = 1) OR (?2 AND sms_opt_in = 1))) AS everyone,
       (SELECT count(*) FROM clients WHERE email IS NULL AND NOT ?2) AS unreachable,
       (SELECT count(*) FROM outbox WHERE status = 'queued') AS queued,
       (SELECT count(*) FROM outbox WHERE status = 'sent' AND sent_ms >= ?1) AS today`,
  )
    .bind(Date.now() - (Date.now() % 86_400_000), sms ? 1 : 0)
    .first<{ everyone: number; unreachable: number; queued: number; today: number }>())!
  const failed = (await c.env.DB.prepare(`SELECT to_email, subject, error FROM outbox WHERE status = 'failed' ORDER BY id DESC LIMIT 20`)
    .all<{ to_email: string; subject: string; error: string }>()).results
  const unsent = (await c.env.DB.prepare(`SELECT phone, error FROM sms WHERE status = 'failed' ORDER BY id DESC LIMIT 20`)
    .all<{ phone: string; error: string }>()).results
  const keys = Object.keys(DEFAULT_TEMPLATES) as TemplateKey[]
  const texts = await Promise.all(keys.map((k) => getTemplate(c.env.DB, k)))
  const picked = new Set(draft.picked)
  const addresses = await listAddresses(c.env.DB)

  return c.html(
    <AdminLayout title="הודעות" user={c.get('user')} error={error} notice={c.req.query('notice')}>
      <form method="post" action="/admin/messages" class="compose">
        <fieldset class="card-form">
          <legend>למי לשלוח?</legend>
          <label class="choice"><input type="radio" name="to" value="all" checked={draft.to === 'all'} />כל הלקוחות ({stats.everyone})</label>
          <label class="choice"><input type="radio" name="to" value="picked" checked={draft.to === 'picked'} />לקוחות שאבחר</label>
          <div class="picker">
            <input type="search" id="find" placeholder="חיפוש לפי שם" aria-label="חיפוש לקוחה" />
            <ul class="people">
              {clients.map((x) => (
                <li>
                  <label class="choice">
                    <input type="checkbox" name="client" value={String(x.id)} checked={picked.has(x.id)} />
                    <span>{x.name}</span>
                    {!!x.unsubscribed && <small class="tag">ביקשה הסרה</small>}
                  </label>
                </li>
              ))}
            </ul>
            <p class="muted" id="count" />
            <p class="muted">"כל הלקוחות" נשלח רק למי שאישרה לקבל הודעות.{stats.unreachable > 0 && ` ${stats.unreachable} לקוחות בלי דוא"ל לא מופיעות כאן.`}</p>
          </div>
        </fieldset>

        <fieldset class="card-form">
          <legend>מה לכתוב?</legend>
          <div class="chips">
            {STARTERS.map((s) => (
              <button type="button" class="chip" data-subject={s.subject} data-body={s.body.replace('LINK', c.env.SITE_URL)}>{s.label}</button>
            ))}
          </div>
          {sms && (
            <div role="radiogroup" aria-label="איך לשלוח">
              {Object.entries(VIA).map(([value, label]) => <label class="choice"><input type="radio" name="via" value={value} checked={draft.via === value} />{label}</label>)}
            </div>
          )}
          <label>נושא<input name="subject" id="subject" value={draft.subject} required={!sms || draft.via !== 'sms'} maxlength={150} /></label>
          <label class="check"><input type="checkbox" name="greet" id="greet" checked={draft.greet} />לפתוח ב"היי" ושם הלקוחה</label>
          <label>ההודעה<textarea name="body" id="body" required maxlength={4000}>{draft.body}</textarea></label>
          <Insert words={['שם']} />
          {/* A message to clients is not about one appointment, so the address itself goes in. */}
          <div class="chips">
            {addresses.map((x) => <button type="button" class="chip" data-insert={x.text}>+ {x.text}</button>)}
          </div>
          <div class="preview" id="preview" hidden />
          <button>שליחה</button>
        </fieldset>
      </form>
      <p class="muted">נשלחו היום {stats.today} מתוך 100. ממתינות בתור: {stats.queued}. מעל 40 ביום, השאר יישלחו למחרת.</p>
      {failed.length > 0 && (
        <section>
          <h2>הודעות שנכשלו</h2>
          <ul class="list">{failed.map((m) => <li><bdi>{m.to_email}</bdi> · {m.subject}<div class="muted" dir="ltr">{m.error}</div></li>)}</ul>
          <form method="post" action="/admin/messages/retry"><button class="ghost">לנסות שוב</button></form>
        </section>
      )}
      {unsent.length > 0 && (
        <section>
          <h2>הודעות SMS שלא נשלחו</h2>
          <ul class="list">{unsent.map((m) => <li><bdi dir="ltr">{m.phone}</bdi><div class="muted" dir="ltr">{m.error}</div></li>)}</ul>
        </section>
      )}
      {sms && <p><a class="button ghost" href="/admin/messages/sms">SMS: מה נשלח וכמה נשאר</a></p>}
      {sms && <p class="muted">ההודעות האוטומטיות נשלחות במייל וגם ב-SMS ממספר הטלפון שלך. ב-SMS אין נושא, והוא מוגבל לכ-1,000 תווים.</p>}
      <section>
        <h2>ההודעות האוטומטיות</h2>
        <p class="muted">נשלחות לבד. המילים בסוגריים, כמו {'{שם}'}, מתחלפות בפרטים של כל תור.</p>
        {keys.map((key, i) => (
          <article class="template">
            <h3>{DEFAULT_TEMPLATES[key].label}</h3>
            <p><strong>{toWords(texts[i]!.subject)}</strong></p>
            <p class="pre">{toWords(texts[i]!.body)}</p>
            <a class="button ghost" href={`/admin/messages/template/${key}`} aria-label={`עריכה: ${DEFAULT_TEMPLATES[key].label}`}>עריכה</a>
          </article>
        ))}
      </section>
      <script src="/messages.js" defer />
    </AdminLayout>,
    status,
  )
}

const blank: Draft = { to: 'all', picked: [], greet: true, subject: '', body: '', via: 'both' }
const back = (notice: string) => `/admin/messages?notice=${encodeURIComponent(notice)}`

type SmsRow = { phone: string; body: string; status: string; error: string | null; shipment_id: string | null; at: number; name: string | null }

const WAITING: Record<string, string> = { queued: 'ממתינה לשליחה', sending: 'בשליחה', failed: 'לא נשלחה' }
/** TextMe's delivery codes: 0 and 102 arrived; -1 and 2 left with no confirmation yet. */
function arrival(row: SmsRow, report?: Delivery) {
  if (row.status !== 'sent') return WAITING[row.status]
  if (!report || ['-1', '2'].includes(String(report.status))) return 'נשלחה'
  return ['0', '102'].includes(String(report.status)) ? 'הגיע ליעד' : (report.message_he ?? 'לא הגיעה')
}

messageAdmin.get('/admin/messages/sms', async (c) => {
  if (!smsConfigured(c.env)) return c.notFound()
  const [report, { results }] = await Promise.all([
    smsReport(c.env, Date.now()),
    c.env.DB.prepare(
      // Numbers are typed with spaces and dashes; what was sent has neither.
      `WITH c AS MATERIALIZED (SELECT replace(replace(replace(replace(phone, '-', ''), ' ', ''), '+972', '0'), '.', '') AS phone, name FROM clients)
       SELECT s.phone, s.body, s.status, s.error, s.shipment_id, coalesce(s.sent_ms, s.created_ms) AS at,
         (SELECT name FROM c WHERE c.phone = s.phone LIMIT 1) AS name
       FROM sms s ORDER BY s.id DESC LIMIT 100`,
    ).all<SmsRow>(),
  ])

  return c.html(
    <AdminLayout title="הודעות" user={c.get('user')} bare>
      <h1>הודעות SMS</h1>
      {report.balance !== undefined && (
        <>
          <p class="total">{report.balance}</p>
          <p class="center">הודעות SMS נשארו בחשבון TextMe</p>
        </>
      )}
      {report.error && <p class="error" role="alert">לא הצלחנו לקרוא מ-TextMe: <bdi dir="ltr">{report.error}</bdi></p>}
      {results.length === 0 && <p class="muted">עוד לא נשלחו הודעות.</p>}
      <ul class="list">
        {results.map((row) => (
          <li>
            <strong>{row.name ?? <bdi>{row.phone}</bdi>}</strong> · {arrival(row, report.deliveries.get(row.shipment_id ?? ''))}
            <div class="muted">{formatHe(row.at)}{row.name && <> · <bdi>{row.phone}</bdi></>}</div>
            {row.status !== 'sent' && row.error && <div class="muted" dir="ltr">{row.error}</div>}
            <details><summary>תוכן ההודעה</summary><p class="pre">{row.body}</p></details>
          </li>
        ))}
      </ul>
      <p class="muted">ההודעות מ-30 הימים האחרונים. אישור הגעה מ-TextMe מוצג לשבוע האחרון.</p>
      <p class="center"><a href="/admin/messages">חזרה להודעות</a></p>
    </AdminLayout>,
  )
})

messageAdmin.get('/admin/messages', (c) => {
  const client = Number(c.req.query('client'))
  return page(c, client ? { ...blank, to: 'picked', picked: [client] } : blank)
})

/** The same message by SMS: a promotion only to those who agreed to SMS, each with their own way out. */
async function textMany(env: Env, draft: Draft, bulk: boolean) {
  if (!smsConfigured(env)) return { queued: 0, tooLong: false }
  const who = [
    draft.to === 'all' ? '1' : 'id IN (SELECT value FROM json_each(?1))',
    ...(bulk ? ['sms_opt_in = 1', 'unsubscribed = 0'] : []),
  ].join(' AND ')
  const statement = env.DB.prepare(`SELECT name, phone, unsub_token FROM clients WHERE ${who} ORDER BY id LIMIT 500`)
  const { results } = await (draft.to === 'all' ? statement : statement.bind(JSON.stringify(draft.picked)))
    .all<{ name: string; phone: string; unsub_token: string }>()
  const body = fromWords((draft.greet ? 'היי {שם},\n\n' : '') + draft.body)
  const messages = results.map((x) => ({
    phone: x.phone,
    priority: bulk ? (2 as const) : (1 as const),
    body: body.replaceAll('{{name}}', () => x.name) + (bulk ? `\n\nלהסרה: ${env.SITE_URL}/unsubscribe/${x.unsub_token}` : ''),
  }))
  return { queued: await queueSms(env, messages), tooLong: messages.some((m) => m.body.length > SMS_MAX_LENGTH) }
}

messageAdmin.post('/admin/messages', async (c) => {
  const form = await c.req.parseBody({ all: true })
  const text = (name: string) => (typeof form[name] === 'string' ? (form[name] as string).trim() : '')
  const draft: Draft = {
    to: text('to') === 'picked' ? 'picked' : 'all',
    picked: [form.client ?? []].flat().map(Number).filter(Number.isInteger),
    greet: text('greet') === 'on',
    subject: text('subject').slice(0, 150),
    body: text('body').replace(/\r\n/g, '\n').slice(0, 4000),
    // Without SMS there is no choice to make.
    via: !smsConfigured(c.env) ? 'email' : text('via') === 'email' || text('via') === 'sms' ? (text('via') as 'email' | 'sms') : 'both',
  }
  if ((!draft.subject && draft.via !== 'sms') || !draft.body) return page(c, draft, 'חסרים נושא או תוכן.', 400)
  if (draft.to === 'picked' && !draft.picked.length) return page(c, draft, 'לא נבחרה אף לקוחה.', 400)

  // A message to several people carries a way out of the list; a note to one person does not.
  const bulk = draft.to === 'all' || draft.picked.length > 1
  const subject = fromWords(draft.subject)
  const body = fromWords((draft.greet ? 'היי {שם},\n\n' : '') + draft.body)
  // "All" means everyone who agreed. Whoever asked to be removed gets no group message; a note meant for her alone still arrives.
  const who = [draft.to === 'all' ? 'marketing_opt_in = 1' : 'id IN (SELECT value FROM json_each(?6))', ...(bulk ? ['unsubscribed = 0'] : [])].join(' AND ')
  // One statement however many clients; each gets their own name and unsubscribe link.
  const statement = c.env.DB.prepare(
    `INSERT INTO outbox (priority, to_email, subject, body, created_ms)
     SELECT ?5, email, replace(?1, '{{name}}', name),
            replace(?2, '{{name}}', name) || CASE WHEN ?5 = 2 THEN char(10) || char(10) || 'להסרה מרשימת התפוצה: ' || ?3 || '/unsubscribe/' || unsub_token ELSE '' END, ?4
     FROM clients WHERE ${who} AND email IS NOT NULL ORDER BY id`,
  )
  const values = [subject, body, c.env.SITE_URL, Date.now(), bulk ? 2 : 1]
  const emailed = draft.via === 'sms' ? 0 : (await statement.bind(...values, ...(draft.to === 'all' ? [] : [JSON.stringify(draft.picked)])).run()).meta.changes
  const texts = draft.via === 'email' ? { queued: 0, tooLong: false } : await textMany(c.env, draft, bulk)
  if (draft.via === 'sms' && texts.tooLong) return page(c, draft, 'ההודעה ארוכה מדי ל-SMS. קצרי אותה או שלחי במייל.', 400)
  sendSoon(c)
  const done = emailed || texts.queued ? 'ההודעה בתור לשליחה.' : 'אין למי לשלוח: אף אחת לא אישרה לקבל הודעות, או שחסרים פרטי קשר.'
  return c.redirect(back(texts.tooLong ? `${done} היא ארוכה מדי ל-SMS ולכן לא תישלח כך.` : done))
})

async function editor(c: Context<App>, key: TemplateKey, error?: string, status: 200 | 400 = 200) {
  const text = await getTemplate(c.env.DB, key)
  return c.html(
    <AdminLayout title="הודעות" user={c.get('user')} error={error}>
      <form method="post" action="/admin/messages/template" class="card-form">
        <h2>{DEFAULT_TEMPLATES[key].label}</h2>
        <input type="hidden" name="key" value={key} />
        <label>נושא<input name="subject" value={toWords(text.subject)} maxlength={150} /></label>
        <label>תוכן<textarea name="body" maxlength={4000} rows={10}>{toWords(text.body)}</textarea></label>
        {key === 'reminder' && <p class="muted">כפתור "אישור הגעה" נוסף לבד בסוף ההודעה.</p>}
        <Insert words={key === 'admin_notice' ? ['שם', 'טלפון', 'אירוע', 'טיפול', 'מועד', 'כתובת', 'מחיר', 'קישור'] : ['שם', 'טיפול', 'מועד', 'כתובת', 'מחיר', 'קישור']} />
        <div class="split">
          <button>שמירה</button>
          <button class="ghost" name="reset" value="1">לנוסח המקורי</button>
        </div>
      </form>
      <p class="center"><a href="/admin/messages">חזרה להודעות</a></p>
      <script src="/messages.js" defer />
    </AdminLayout>,
    status,
  )
}

const isKey = (key: string): key is TemplateKey => Object.hasOwn(DEFAULT_TEMPLATES, key)

messageAdmin.get('/admin/messages/template/:key', (c) => {
  const key = c.req.param('key')
  return isKey(key) ? editor(c, key) : c.notFound()
})

messageAdmin.post('/admin/messages/template', async (c) => {
  const f = await readForm(c)
  const key = f('key')
  if (!isKey(key)) return c.notFound()
  if (f('reset')) await c.env.DB.prepare('DELETE FROM templates WHERE key = ?').bind(key).run()
  else {
    if (!f('subject') || !f('body')) return editor(c, key, 'חסרים נושא או תוכן.', 400)
    await c.env.DB.prepare(
      'INSERT INTO templates (key, subject, body) VALUES (?1, ?2, ?3) ON CONFLICT (key) DO UPDATE SET subject = ?2, body = ?3',
    )
      .bind(key, fromWords(f('subject')).slice(0, 150), fromWords(f('body')).replace(/\r\n/g, '\n').slice(0, 4000))
      .run()
  }
  return c.redirect(back('נשמר.'))
})

messageAdmin.post('/admin/messages/retry', async (c) => {
  await c.env.DB.prepare(`UPDATE outbox SET status = 'queued', attempts = 0 WHERE status = 'failed'`).run()
  sendSoon(c)
  return c.redirect(back('ההודעות חזרו לתור.'))
})
