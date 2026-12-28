import { Hono, type Context } from 'hono'
import { requestCode, verifyCode } from '../auth/codes'
import { requireUser } from '../auth/guard'
import { startSession } from '../auth/session'
import { takenInCalendar } from '../calendar/google'
import { addressOf } from '../db/addresses'
import { book } from '../db/appointments'
import { getClientByEmail, normalizeEmail, upsertClientByEmail, type Client } from '../db/clients'
import { isOpen, openSlots } from '../db/open'
import { getSettings } from '../db/schedule'
import { getTreatment, type Treatment } from '../db/treatments'
import type { App } from '../env'
import { CANCEL_POLICY, CONTACT, duration, price, waLink } from '../lib/text'
import { addDays, formatHe, toLocal } from '../lib/time'
import { inPart, isPart, MAX_RANGE_DAYS, PARTS, type Part } from '../lib/waitlist'
import { notify, sendSoon, tooManyChanges } from '../mail/jobs'
import { smsConfigured } from '../mail/sms'
import { clientIp, localPath, readForm, validDate, validEmail, validName, validPhone } from './forms'
import { Layout } from './layout'
import { CodeForm, SlotPicker } from './parts'

export const booking = new Hono<App>()

const TAKEN = 'השעה הזו כבר לא פנויה. בחרי שעה אחרת.'
const MAX_UPCOMING = 4
const MAX_WAITING = 5
/** How many already-free times are shown to someone asking to wait. */
const OFFERED = 6
const BUSY_DAY = `יש הרבה שינויים היום. לקביעה נוספת צרי קשר: ${CONTACT.phone}`
const TOO_MANY = `יש לך כבר ${MAX_UPCOMING} תורים קרובים. לתור נוסף צרי קשר: ${CONTACT.phone}`

async function findTreatment(c: Context<App>): Promise<Treatment | null> {
  const t = await getTreatment(c.env.DB, Number(c.req.param('id')))
  return t?.active ? t : null
}

async function picker(c: Context<App>, t: Treatment, opts: { date?: string; error?: string; notice?: string; free?: number[] } = {}) {
  const now = Date.now()
  const today = toLocal(now).date
  const { horizonDays } = await getSettings(c.env.DB)
  const open = await openSlots(c.env.DB, t, today, addDays(today, horizonDays), now)
  const date = opts.date && open.has(opts.date) ? opts.date : (open.keys().next().value ?? today)
  const user = c.get('user')
  const client = user ? await getClientByEmail(c.env.DB, user.email) : null
  const address = await addressOf(c.env.DB, t.address_id)
  return c.html(
    <Layout title={t.name} user={user}>
      <section class="panel wide">
        <h1>{t.name}</h1>
        <p class="center">{duration(t.duration_min)} · {price(t.price_ils)}</p>
        <p class="center">{address}</p>
        {t.description && <p class="pre">{t.description}</p>}
        {opts.error && <p class="error" role="alert">{opts.error}</p>}
        {opts.notice && <p class="notice" role="status">{opts.notice}</p>}
        {opts.free && (
          <div class="notice" role="status">
            <p>יש כבר שעות פנויות בזמן שביקשת, אפשר לקבוע עכשיו:</p>
            <ul>{opts.free.map((ms) => <li><a href={`/book/${t.id}/details?start=${ms}`}>{formatHe(ms)}</a></li>)}</ul>
          </div>
        )}
        <SlotPicker open={open} date={date} href={(d) => `/book/${t.id}?date=${d}`} action={`/book/${t.id}/details`} method="get" submit="המשך" />
        <details class="waitlist">
          <summary>לא מצאת מועד מתאים? הצטרפי לרשימת ההמתנה</summary>
          {user ? (
            <form method="post" action="/waitlist">
              <input type="hidden" name="treatment" value={String(t.id)} />
              <label>מתאריך<input type="date" name="date" min={today} max={addDays(today, horizonDays)} required /></label>
              <label>עד תאריך (לא חובה)<input type="date" name="dateTo" min={today} max={addDays(today, horizonDays)} /></label>
              <label>באיזו שעה נוח לך
                <select name="part">{Object.entries(PARTS).map(([key, p]) => <option value={key}>{p.label}</option>)}</select>
              </label>
              {!client && (
                <>
                  <label>שם מלא<input name="name" autocomplete="name" required maxlength={80} /></label>
                  <label>טלפון<input name="phone" type="tel" autocomplete="tel" required /></label>
                </>
              )}
              <button>עדכנו אותי</button>
            </form>
          ) : (
            <p><a href={`/login?next=/book/${t.id}`}>התחברי</a> ונעדכן אותך במייל אם יתפנה מקום.</p>
          )}
        </details>
      </section>
    </Layout>,
  )
}

function DetailsPage({ t, address, start, client, email, user, error, sms }: {
  sms: boolean; t: Treatment; address: string; start: number; client: Client | null; email: string; user: App['Variables']['user']; error?: string
}) {
  return (
    <Layout title="פרטים" user={user}>
      <section class="panel">
        <h1>הפרטים שלך</h1>
        <p class="notice">{t.name} · {formatHe(start)} · {price(t.price_ils)}<br />{address}</p>
        {error && <p class="error" role="alert">{error}</p>}
        <form method="post" action={`/book/${t.id}/details`}>
          <input type="hidden" name="start" value={String(start)} />
          <label>שם מלא<input name="name" autocomplete="name" value={client?.name ?? ''} required maxlength={80} /></label>
          <label>טלפון<input name="phone" type="tel" autocomplete="tel" value={client?.phone ?? ''} required /></label>
          <label>דוא"ל<input name="email" type="email" autocomplete="email" value={email} required readonly={!!user} /></label>
          <div class="policy">
            <strong>מדיניות ביטולים</strong>
            {CANCEL_POLICY.split('. ').map((line) => <p>{line.replace(/\.?$/, '.')}</p>)}
          </div>
          <label class="check"><input type="checkbox" name="policy" required data-error="יש לאשר את מדיניות הביטולים" />קראתי ואני מאשרת את מדיניות הביטולים</label>
          <label class="check"><input type="checkbox" name="optin" checked={!!client?.marketing_opt_in} />אשמח לקבל עדכונים ומבצעים במייל</label>
          {sms && <label class="check"><input type="checkbox" name="smsOptin" checked={!!client?.sms_opt_in} />אשמח לקבל עדכונים ומבצעים גם ב-SMS</label>}
          <button>{user ? 'קביעת התור' : 'שליחת קוד אישור'}</button>
        </form>
      </section>
    </Layout>
  )
}

booking.get('/book/:id', async (c) => {
  const t = await findTreatment(c)
  if (!t) return c.notFound()
  return picker(c, t, { date: c.req.query('date'), notice: c.req.query('waiting') ? 'נרשמת לרשימת ההמתנה.' : undefined })
})

booking.get('/book/:id/details', async (c) => {
  const t = await findTreatment(c)
  if (!t) return c.notFound()
  const start = Number(c.req.query('start'))
  if (!(await isOpen(c.env.DB, t, start, Date.now()))) return picker(c, t, { error: TAKEN })
  const user = c.get('user')
  const client = user ? await getClientByEmail(c.env.DB, user.email) : null
  return c.html(<DetailsPage sms={smsConfigured(c.env)} t={t} address={await addressOf(c.env.DB, t.address_id)} start={start} client={client} email={user?.email ?? ''} user={user} />)
})

/** Reads and checks the details form; the same fields come back with the code. */
async function readDetails(c: Context<App>) {
  const f = await readForm(c)
  const user = c.get('user')
  const d = {
    start: Number(f('start')),
    name: f('name'),
    phone: f('phone'),
    email: normalizeEmail(user?.email ?? f('email')),
    optIn: f('optin') === 'on',
    // Undefined while the box is not shown, so a standing answer is left as it is.
    smsOptIn: smsConfigured(c.env) ? f('smsOptin') === 'on' : undefined,
  }
  const error = !validName(d.name) ? 'חסר שם.'
    : !validPhone(d.phone) ? 'מספר הטלפון לא תקין.'
    : !validEmail(d.email) ? 'כתובת הדוא"ל לא תקינה.'
    : f('policy') !== 'on' ? 'יש לאשר את מדיניות הביטולים.'
    : ''
  return { ...d, error, code: f('code') }
}

type Details = Awaited<ReturnType<typeof readDetails>>

const carried = (d: Details) => ({
  start: String(d.start), name: d.name, phone: d.phone, email: d.email, policy: 'on', optin: d.optIn ? 'on' : '', smsOptin: d.smsOptIn ? 'on' : '',
})

async function complete(c: Context<App>, t: Treatment, d: Details) {
  const client = await upsertClientByEmail(c.env.DB, d, !!c.get('user'))
  if (await tooManyChanges(c.env.DB, d.email)) return picker(c, t, { error: BUSY_DAY })
  if (!(await isOpen(c.env.DB, t, d.start, Date.now()))) return picker(c, t, { error: TAKEN, date: toLocal(d.start).date })
  const { gapMin } = await getSettings(c.env.DB)
  if (await takenInCalendar(c.env, d.start, d.start + t.duration_min * 60_000, gapMin)) {
    return picker(c, t, { error: TAKEN, date: toLocal(d.start).date })
  }
  const id = await book(c.env.DB, { clientId: client.id, treatment: t, startMs: d.start, gapMin, maxUpcoming: MAX_UPCOMING })
  if (!id) {
    const free = await isOpen(c.env.DB, t, d.start, Date.now())
    return picker(c, t, { error: free ? TOO_MANY : TAKEN, date: toLocal(d.start).date })
  }
  await c.env.DB.prepare('DELETE FROM waitlist WHERE client_id = ?1 AND treatment_id = ?2 AND date <= ?3 AND coalesce(date_to, date) >= ?3')
    .bind(client.id, t.id, toLocal(d.start).date)
    .run()
  await notify(c.env, 'booked', id, true)
  sendSoon(c)
  return c.redirect('/account?done=booked')
}

booking.post('/book/:id/details', async (c) => {
  const t = await findTreatment(c)
  if (!t) return c.notFound()
  const d = await readDetails(c)
  const user = c.get('user')
  if (d.error) {
    const client = user ? await getClientByEmail(c.env.DB, user.email) : null
    return c.html(<DetailsPage sms={smsConfigured(c.env)} t={t} address={await addressOf(c.env.DB, t.address_id)} start={d.start} client={client} email={d.email} user={user} error={d.error} />, 400)
  }
  if (!(await isOpen(c.env.DB, t, d.start, Date.now()))) return picker(c, t, { error: TAKEN })
  if (user) return complete(c, t, d)

  const sent = await requestCode(c.env, d.email, clientIp(c), Date.now())
  if (!sent.ok && sent.reason === 'limit') {
    return picker(c, t, { error: `לא הצלחנו לשלוח קוד כרגע. אפשר לקבוע בוואטסאפ: ${CONTACT.phone}` })
  }
  sendSoon(c)
  return c.html(
    <Layout title="אישור" user={null}>
      <CodeForm action={`/book/${t.id}/confirm`} email={d.email} hidden={carried(d)} />
    </Layout>,
  )
})

booking.post('/book/:id/confirm', async (c) => {
  const t = await findTreatment(c)
  if (!t) return c.notFound()
  const d = await readDetails(c)
  if (d.error) return picker(c, t, { error: d.error })
  if (!c.get('user')) {
    if (!(await verifyCode(c.env, d.email, d.code, Date.now()))) {
      return c.html(
        <Layout title="אישור" user={null}>
          <CodeForm action={`/book/${t.id}/confirm`} email={d.email} hidden={carried(d)} error="הקוד שגוי או שפג תוקפו." />
        </Layout>,
        400,
      )
    }
    await startSession(c, d.email)
  }
  return complete(c, t, d)
})

booking.post('/waitlist', requireUser, async (c) => {
  const f = await readForm(c)
  const user = c.get('user')!
  const t = await getTreatment(c.env.DB, Number(f('treatment')))
  if (!t?.active) return c.notFound()
  const date = f('date')
  const today = toLocal(Date.now()).date
  const { horizonDays } = await getSettings(c.env.DB)
  if (!validDate(date) || date < today || date > addDays(today, horizonDays)) return picker(c, t, { error: 'בחרי תאריך קרוב.' })
  const dateTo = f('dateTo') || date
  if (!validDate(dateTo) || dateTo < date || dateTo > addDays(date, MAX_RANGE_DAYS)) {
    return picker(c, t, { error: `טווח התאריכים צריך להיות עד ${MAX_RANGE_DAYS} ימים.` })
  }
  const part: Part = isPart(f('part')) ? (f('part') as Part) : 'any'
  // Emails go out only when a time frees up, so waiting for one that is free now would be waiting for nothing.
  const open = await openSlots(c.env.DB, t, date, dateTo, Date.now())
  const free = [...open.values()].flat().filter((ms) => inPart(ms, part)).slice(0, OFFERED)
  if (free.length) return picker(c, t, { free, date: toLocal(free[0]!).date })
  let client = await getClientByEmail(c.env.DB, user.email)
  if (!client) {
    if (!validName(f('name')) || !validPhone(f('phone'))) return picker(c, t, { error: 'חסרים שם או טלפון.' })
    client = await upsertClientByEmail(c.env.DB, { email: user.email, name: f('name'), phone: f('phone') })
  }
  const added = await c.env.DB.prepare(
    `INSERT INTO waitlist (client_id, treatment_id, date, created_at, date_to, part)
     SELECT ?1, ?2, ?3, ?4, ?7, ?8 WHERE (SELECT count(*) FROM waitlist WHERE client_id = ?1 AND coalesce(date_to, date) >= ?5) < ?6
     ON CONFLICT (client_id, treatment_id, date) DO UPDATE SET date_to = excluded.date_to, part = excluded.part`,
  )
    .bind(client.id, t.id, date, Date.now(), today, MAX_WAITING, dateTo, part)
    .run()
  if (!added.meta.changes) {
    const already = await c.env.DB.prepare('SELECT 1 AS x FROM waitlist WHERE client_id = ? AND treatment_id = ? AND date = ?')
      .bind(client.id, t.id, date)
      .first()
    if (!already) return picker(c, t, { error: `אפשר להמתין ל-${MAX_WAITING} מועדים לכל היותר.` })
  }
  return c.redirect(localPath(`/book/${t.id}?waiting=1`))
})
