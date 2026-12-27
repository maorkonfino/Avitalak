import { Hono, type Context } from 'hono'
import { hmac } from '../auth/hash'
import { calendarConnected, calendarStatus, syncBusy } from '../calendar/google'
import { between } from '../db/appointments'
import { blocksBetween } from '../db/blocks'
import { getSettings } from '../db/schedule'
import type { App, Env } from '../env'
import { waLink } from '../lib/text'
import { formatHe, toLocal } from '../lib/time'
import { readForm } from '../pages/forms'
import { AdminLayout, shortDate } from './layout'

export const systemAdmin = new Hono<App>()

export const feedToken = async (env: Env) => (await hmac(env.SESSION_SECRET, 'calendar-feed')).slice(0, 40)

systemAdmin.get('/admin/waitlist', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT w.id, w.date, t.name AS treatment, c.name, c.phone FROM waitlist w
     JOIN clients c ON c.id = w.client_id JOIN treatments t ON t.id = w.treatment_id
     WHERE w.date >= ? ORDER BY w.date, w.id LIMIT 200`,
  )
    .bind(toLocal(Date.now()).date)
    .all<{ id: number; date: string; treatment: string; name: string; phone: string }>()
  return c.html(
    <AdminLayout title="המתנה" user={c.get('user')}>
      {results.length === 0 && <p>אין ממתינות.</p>}
      <ul class="list">
        {results.map((w) => (
          <li class="row">
            <span>{shortDate(w.date)} · {w.name} · {w.treatment}</span>
            <a href={waLink(w.phone, `היי ${w.name}, התפנה מקום ב-${shortDate(w.date)}: `)}>וואטסאפ</a>
            <form method="post" action={`/admin/waitlist/${w.id}/remove`}><button class="ghost">הסרה</button></form>
          </li>
        ))}
      </ul>
    </AdminLayout>,
  )
})

systemAdmin.post('/admin/waitlist/:id/remove', async (c) => {
  await c.env.DB.prepare('DELETE FROM waitlist WHERE id = ?').bind(Number(c.req.param('id'))).run()
  return c.redirect('/admin/waitlist')
})

const FIELDS = [
  { key: 'slotStep', label: 'מרווח בין שעות מוצעות (דקות)', min: 5, max: 60 },
  { key: 'horizonDays', label: 'כמה ימים קדימה אפשר לקבוע', min: 1, max: 365 },
  { key: 'noticeHours', label: 'התראה מינימלית לקביעה (שעות)', min: 0, max: 168 },
  { key: 'gapMin', label: 'הפסקה בין תורים (דקות)', min: 0, max: 120 },
] as const

async function settingsPage(c: Context<App>, error?: string, status: 200 | 400 = 200) {
  const settings = await getSettings(c.env.DB)
  const feed = `${new URL(c.req.url).origin}/calendar/${await feedToken(c.env)}.ics`
  const connected = calendarConnected(c.env)
  const calendar = await calendarStatus(c.env.DB)
  return c.html(
    <AdminLayout title="הגדרות" user={c.get('user')} error={error} notice={c.req.query('saved') ? 'נשמר.' : undefined}>
      <section class="panel">
        <form method="post" action="/admin/settings">
          {FIELDS.map((f) => (
            <label>{f.label}<input type="number" name={f.key} min={f.min} max={f.max} value={String(settings[f.key])} required /></label>
          ))}
          <button>שמירה</button>
        </form>
        <h2>חסימה לפי יומן Google</h2>
        {!connected ? (
          <p class="muted">לא מחובר. פגישות ביומן שלך לא חוסמות שעות באתר.</p>
        ) : (
          <>
            {calendar.error && <p class="error">העדכון האחרון נכשל ({calendar.error}). האתר משתמש במה שנקרא לאחרונה.</p>}
            <p>{calendar.ok ? `מחובר. עודכן לאחרונה: ${formatHe(calendar.ok)}` : 'עדיין לא נקרא מהיומן.'}</p>
            <p class="muted">זמנים שבהם את "עסוקה" ביומן לא מוצעים ללקוחות. אירוע של יום שלם צריך לסמן כ"עסוק" כדי שיחסום.</p>
            <form method="post" action="/admin/calendar-sync"><button class="ghost">עדכון עכשיו</button></form>
          </>
        )}
        <h2>היומן בטלפון</h2>
        <p>הוסיפי את הכתובת הזו כ"לוח שנה במנוי" באייפון או ביומן Google. היא פרטית: מי שמחזיק בה רואה את התורים.</p>
        <input readonly dir="ltr" value={feed} aria-label="כתובת היומן" />
        <h2>גיבוי</h2>
        <p><a class="button ghost" href="/admin/backup">הורדת כל הנתונים</a></p>
        <p class="muted">הקובץ מכיל פרטי לקוחות. שמרי אותו במקום בטוח.</p>
      </section>
    </AdminLayout>,
    status,
  )
}

systemAdmin.get('/admin/settings', (c) => settingsPage(c))

systemAdmin.post('/admin/calendar-sync', async (c) => {
  await syncBusy(c.env, Date.now())
  return c.redirect('/admin/settings')
})

systemAdmin.post('/admin/settings', async (c) => {
  const f = await readForm(c)
  const values = FIELDS.map((field) => {
    const v = f(field.key)
    return /^\d+$/.test(v) && Number(v) >= field.min && Number(v) <= field.max ? { key: field.key, value: v } : null
  })
  if (values.some((v) => !v)) return settingsPage(c, 'אחד הערכים מחוץ לטווח.', 400)
  await c.env.DB.prepare(
    `INSERT INTO settings (key, value) SELECT value ->> 'key', value ->> 'value' FROM json_each(?) WHERE true
     ON CONFLICT (key) DO UPDATE SET value = excluded.value`,
  )
    .bind(JSON.stringify(values))
    .run()
  return c.redirect('/admin/settings?saved=1')
})

// Sign-in codes, sessions and queued mail are left out on purpose.
const BACKUP_TABLES = ['clients', 'treatments', 'weekly_hours', 'overrides', 'appointments', 'waitlist', 'templates', 'settings', 'blocks']

systemAdmin.get('/admin/backup', async (c) => {
  const results = await c.env.DB.batch(BACKUP_TABLES.map((t) => c.env.DB.prepare(`SELECT * FROM ${t}`)))
  const data = Object.fromEntries(BACKUP_TABLES.map((t, i) => [t, results[i]!.results]))
  c.header('content-disposition', `attachment; filename="avital-backup-${toLocal(Date.now()).date}.json"`)
  return c.json(data)
})

export const feeds = new Hono<App>()

const icsTime = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '')
const icsText = (v: string) => v.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n')

feeds.get('/calendar/:file', async (c) => {
  if (c.req.param('file') !== `${await feedToken(c.env)}.ics`) return c.notFound()
  const now = Date.now()
  const list = (await between(c.env.DB, now - 30 * 86_400_000, now + 365 * 86_400_000)).filter((a) => a.status !== 'cancelled')
  const blocks = await blocksBetween(c.env.DB, now - 30 * 86_400_000, now + 365 * 86_400_000)
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//avitalak//booking//HE', 'X-WR-CALNAME:Avital',
    ...list.flatMap((a) => [
      'BEGIN:VEVENT',
      `UID:${a.id}@avitalak`,
      `DTSTAMP:${icsTime(a.updated_at)}`,
      `DTSTART:${icsTime(a.start_ms)}`,
      `DTEND:${icsTime(a.end_ms)}`,
      `SUMMARY:${icsText(`${a.client_name} · ${a.treatment_name}`)}`,
      `DESCRIPTION:${icsText(a.client_phone)}`,
      'END:VEVENT',
    ]),
    ...blocks.flatMap((b) => [
      'BEGIN:VEVENT',
      `UID:block-${b.id}@avitalak`,
      `DTSTAMP:${icsTime(b.start_ms)}`,
      `DTSTART:${icsTime(b.start_ms)}`,
      `DTEND:${icsTime(b.end_ms)}`,
      `SUMMARY:${icsText(b.note || 'חסום')}`,
      'END:VEVENT',
    ]),
    'END:VCALENDAR',
  ]
  return c.body(lines.join('\r\n') + '\r\n', 200, { 'content-type': 'text/calendar; charset=utf-8' })
})
