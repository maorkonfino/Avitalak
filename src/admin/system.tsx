import { Hono, type Context } from 'hono'
import { pushEvents } from '../calendar/events'
import { calendarConnected, calendarStatus, syncBusy } from '../calendar/google'
import { ABOUT_MAX, aboutText, saveAbout } from '../db/about'
import { getSettings } from '../db/schedule'
import type { App } from '../env'
import { gmailConfigured, gmailConnection } from '../mail/gmail'
import { formatHe, toLocal } from '../lib/time'
import { readForm } from '../pages/forms'
import { sendSms, SMS_SENDER, smsConfigured } from '../mail/sms'
import { AdminLayout } from './layout'

export const systemAdmin = new Hono<App>()

const FIELDS = [
  { key: 'slotStep', label: 'מרווח בין שעות מוצעות (דקות)', min: 5, max: 60 },
  { key: 'horizonDays', label: 'כמה ימים קדימה אפשר לקבוע', min: 1, max: 365 },
  { key: 'noticeHours', label: 'לקוחות קובעות לפחות כמה שעות מראש', min: 0, max: 168 },
  { key: 'gapMin', label: 'הפסקה בין תורים (דקות)', min: 0, max: 120 },
] as const

async function settingsPage(c: Context<App>, error?: string, status: 200 | 400 = 200) {
  const settings = await getSettings(c.env.DB)
  const connected = calendarConnected(c.env)
  const smsError = await c.env.DB.prepare("SELECT value FROM settings WHERE key = 'smsError'").first<string>('value')
  const calendar = await calendarStatus(c.env.DB)
  const gmail = gmailConfigured(c.env) ? await gmailConnection(c.env.DB) : null
  const [title, intro, full] = [await aboutText(c.env.DB, 'title'), await aboutText(c.env.DB, 'intro'), await aboutText(c.env.DB, 'full')]
  return c.html(
    <AdminLayout title="הגדרות" user={c.get('user')} error={error} notice={c.req.query('saved') ? 'נשמר.' : c.req.query('tested') ? 'הודעת הבדיקה נשלחה.' : undefined}>
      <section class="panel">
        <form method="post" action="/admin/settings">
          {FIELDS.map((f) => (
            <label>{f.label}<input type="number" name={f.key} min={f.min} max={f.max} value={String(settings[f.key])} required /></label>
          ))}
          <button>שמירה</button>
        </form>
        <h2>הטקסט עלי</h2>
        <form method="post" action="/admin/settings/about">
          <label>כותרת<input name="title" value={title} maxlength={80} /></label>
          <label>בדף הבית (קצר)<textarea name="intro" rows={5} maxlength={ABOUT_MAX}>{intro}</textarea></label>
          <label>בדף "עלי"<textarea name="full" rows={16} maxlength={ABOUT_MAX}>{full}</textarea></label>
          <p class="muted">שורה ריקה מתחילה פסקה חדשה. תיבה ריקה מחזירה את הטקסט המקורי.</p>
          <button>שמירת הטקסט</button>
        </form>
        <h2>שליחת דוא"ל</h2>
        {!gmailConfigured(c.env) ? (
          <p class="muted">החיבור ל-Gmail עוד לא הוגדר באתר.</p>
        ) : (
          <>
            {gmail?.broken ? <p class="error">ההרשאה של {gmail.email} פגה. צריך לאשר מחדש.</p> : <p>{gmail ? `נשלח מ-${gmail.email}` : 'לא מחובר.'}</p>}
            <p><a class="button ghost" href="/connect-gmail">{gmail ? 'חיבור מחדש' : 'חיבור ל-Gmail'}</a></p>
          </>
        )}
        <h2>SMS</h2>
        {!smsConfigured(c.env) ? (
          <p class="muted">שליחת SMS עוד לא הוגדרה.</p>
        ) : (
          <>
            <p>הודעות ללקוחות נשלחות גם ב-SMS מהמספר {SMS_SENDER}.</p>
            {smsError && <p class="error">השליחה האחרונה נכשלה: <bdi dir="ltr">{smsError}</bdi></p>}
            <form method="post" action="/admin/sms-test"><button class="ghost">שליחת SMS בדיקה אליי</button></form>
          </>
        )}
        <h2>יומן Google</h2>
        {!connected ? (
          <p class="muted">לא מחובר. פגישות ביומן שלך לא חוסמות שעות באתר.</p>
        ) : (
          <>
            {calendar.writeError && (
              <p class="error">
                התורים לא נכתבים ליומן ({calendar.writeError}). צריך לשתף את היומן עם הרשאה "ביצוע שינויים באירועים".
              </p>
            )}
            {calendar.error && <p class="error">העדכון האחרון נכשל ({calendar.error}). האתר משתמש במה שנקרא לאחרונה.</p>}
            <p>{calendar.ok ? `מחובר. עודכן לאחרונה: ${formatHe(calendar.ok)}` : 'עדיין לא נקרא מהיומן.'}</p>
            <p class="muted">תורים שנקבעים באתר נכנסים ליומן שלך.</p>
            <p class="muted">זמנים שבהם את "עסוקה" ביומן לא מוצעים ללקוחות. אירוע של יום שלם צריך לסמן כ"עסוק" כדי שיחסום.</p>
            <form method="post" action="/admin/calendar-sync"><button class="ghost">עדכון עכשיו</button></form>
          </>
        )}
        <h2>גיבוי</h2>
        <p><a class="button ghost" href="/admin/backup">הורדת כל הנתונים</a></p>
        <p class="muted">הקובץ מכיל פרטי לקוחות. שמרי אותו במקום בטוח.</p>
      </section>
    </AdminLayout>,
    status,
  )
}

systemAdmin.get('/admin/settings', (c) => settingsPage(c))

systemAdmin.post('/admin/sms-test', async (c) => {
  if (!smsConfigured(c.env)) return c.notFound()
  const answer = await sendSms(c.env, SMS_SENDER, 'בדיקה מהאתר של אביטל').catch((e) => ({ status: -1, message: String(e) }))
  if (answer.status !== 0) return settingsPage(c, `לא נשלח: ${answer.status} ${answer.message}`, 400)
  return c.redirect('/admin/settings?tested=1')
})

systemAdmin.post('/admin/calendar-sync', async (c) => {
  await syncBusy(c.env, Date.now())
  await pushEvents(c.env)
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

systemAdmin.post('/admin/settings/about', async (c) => {
  const f = await readForm(c)
  const [title, intro, full] = [f('title'), f('intro'), f('full')]
  if (title.length > 80 || Math.max(intro.length, full.length) > ABOUT_MAX) return settingsPage(c, 'הטקסט ארוך מדי.', 400)
  await saveAbout(c.env.DB, 'title', title)
  await saveAbout(c.env.DB, 'intro', intro)
  await saveAbout(c.env.DB, 'full', full)
  return c.redirect('/admin/settings?saved=1')
})

// Sign-in codes, sessions and queued mail are left out on purpose.
const BACKUP_TABLES = ['addresses', 'categories', 'clients', 'treatments', 'weekly_hours', 'overrides', 'appointments', 'waitlist', 'templates', 'settings']

systemAdmin.get('/admin/backup', async (c) => {
  const results = await c.env.DB.batch(BACKUP_TABLES.map((t) => c.env.DB.prepare(`SELECT * FROM ${t}`)))
  const data = Object.fromEntries(BACKUP_TABLES.map((t, i) => [t, results[i]!.results]))
  c.header('content-disposition', `attachment; filename="avital-backup-${toLocal(Date.now()).date}.json"`)
  return c.json(data)
})
