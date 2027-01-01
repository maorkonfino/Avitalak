import { Hono, type Context } from 'hono'
import { requestCode, verifyCode } from '../auth/codes'
import { requireUser } from '../auth/guard'
import { endSession, startSession } from '../auth/session'
import { takenInCalendar } from '../calendar/google'
import { canClientChange, forClient, getAppointment, isVisit, move, setStatus, type Appointment } from '../db/appointments'
import { getClientByEmail, normalizeEmail, upsertClientByEmail } from '../db/clients'
import { isOpen, openSlots } from '../db/open'
import { getSettings } from '../db/schedule'
import { recordAppointment } from '../db/activity'
import { visibleTo } from '../db/permanent'
import { getTreatment, listTreatments } from '../db/treatments'
import type { App } from '../env'
import { CONTACT, waLink, priceOf } from '../lib/text'
import { addDays, formatHe, toLocal } from '../lib/time'
import { announceSignUp, notify, onFreed, sendSoon, tooManyChanges } from '../mail/jobs'
import { clientIp, localPath, readForm, validEmail } from './forms'
import { Layout } from './layout'
import { shortDate } from '../admin/layout'
import { CodeForm, SlotPicker } from './parts'
import { smsConfigured } from '../mail/sms'
import { fullName, isComplete, profileError, profileOf, ProfileFields, readProfile, type Profile } from './profile'

export const account = new Hono<App>()

const TOO_LATE = 'נשארו פחות מ-24 שעות לתור, ולכן אי אפשר לשנות או לבטל כאן. ביטול בשלב הזה מחויב בתשלום מלא. צרי קשר עם אביטל.'

function LoginPage({ next, error }: { next: string; error?: string }) {
  return (
    <Layout title="התחברות">
      <section class="panel">
        <h1>התחברות</h1>
        <p>בלי סיסמה: נשלח אלייך קוד חד-פעמי.</p>
        {error && <p class="error" role="alert">{error}</p>}
        <form method="post" action="/login">
          <input type="hidden" name="next" value={next} />
          <label>דוא"ל<input name="email" type="email" autocomplete="email" required /></label>
          <button>שליחת קוד</button>
        </form>
      </section>
    </Layout>
  )
}

account.get('/login', (c) => {
  const next = localPath(c.req.query('next') ?? '')
  return c.get('user') ? c.redirect(next) : c.html(<LoginPage next={next} />)
})

account.post('/login', async (c) => {
  const f = await readForm(c)
  const email = normalizeEmail(f('email'))
  const next = localPath(f('next'))
  if (!validEmail(email)) return c.html(<LoginPage next={next} error='כתובת הדוא"ל לא תקינה.' />, 400)
  const sent = await requestCode(c.env, email, clientIp(c), Date.now())
  if (!sent.ok && sent.reason === 'limit') return c.html(<LoginPage next={next} error="יותר מדי ניסיונות. נסי שוב מאוחר יותר." />, 429)
  sendSoon(c)
  return c.html(
    <Layout title="אישור">
      <CodeForm action="/login/confirm" email={email} hidden={{ email, next }} />
    </Layout>,
  )
})

account.post('/login/confirm', async (c) => {
  const f = await readForm(c)
  const email = normalizeEmail(f('email'))
  const next = localPath(f('next'))
  if (!(await verifyCode(c.env, email, f('code'), Date.now()))) {
    return c.html(
      <Layout title="אישור">
        <CodeForm action="/login/confirm" email={email} hidden={{ email, next }} error="הקוד שגוי או שפג תוקפו." />
      </Layout>,
      400,
    )
  }
  await startSession(c, email)
  const complete = isComplete(await getClientByEmail(c.env.DB, email))
  if (complete) {
    await announceSignUp(c.env, email)
    sendSoon(c)
  }
  return c.redirect(complete ? next : `/signup?next=${encodeURIComponent(next)}`)
})

function SignupPage({ user, next, typed, error }: { user: App['Variables']['user']; next: string; typed?: Partial<Profile>; error?: string }) {
  return (
    <Layout title="הרשמה" user={user}>
      <section class="panel">
        <h1>עוד כמה פרטים</h1>
        <p>כדי לקבוע תור צריך שם ומספר טלפון.</p>
        {error && <p class="error" role="alert">{error}</p>}
        <form method="post" action="/signup">
          <input type="hidden" name="next" value={next} />
          <ProfileFields values={typed} />
          <label>דוא"ל<input type="email" value={user!.email} readonly /></label>
          <button>שמירה</button>
        </form>
      </section>
    </Layout>
  )
}

account.get('/signup', requireUser, async (c) => {
  const user = c.get('user')!
  const next = localPath(c.req.query('next') ?? '')
  const client = await getClientByEmail(c.env.DB, user.email)
  // She signs in to manage, not to book.
  if (user.isAdmin || isComplete(client)) return c.redirect(next)
  return c.html(<SignupPage user={user} next={next} typed={profileOf(client)} />)
})

account.post('/signup', requireUser, async (c) => {
  const f = await readForm(c)
  const user = c.get('user')!
  const next = localPath(f('next'))
  const profile = readProfile(f)
  const error = profileError(profile)
  if (error) return c.html(<SignupPage user={user} next={next} typed={profile} error={error} />, 400)
  await upsertClientByEmail(c.env.DB, { email: user.email, name: fullName(profile), phone: profile.phone })
  await announceSignUp(c.env, user.email)
  sendSoon(c)
  return c.redirect(next)
})

account.post('/logout', async (c) => {
  await endSession(c)
  return c.redirect('/')
})

const DONE: Record<string, string> = { booked: 'התור נקבע! שלחנו אישור במייל.', moved: 'התור עודכן.', cancelled: 'התור בוטל.' }

/** 20270601T070000Z, as both calendars want it. */
const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, '')
const title = (a: Appointment) => `${a.treatment_name} · Avital`

const googleLink = (a: Appointment) =>
  `https://calendar.google.com/calendar/render?${new URLSearchParams({
    action: 'TEMPLATE',
    text: title(a),
    dates: `${stamp(a.start_ms)}/${stamp(a.end_ms)}`,
    location: a.address,
  })}`

function calendarFile(a: Appointment): string {
  // In this format a comma, a semicolon and a backslash have meanings of their own.
  const text = (v: string) => v.replace(/[\\;,]/g, '\\$&').replace(/\r?\n/g, '\\n')
  return [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//avitalak.co.il//HE',
    'BEGIN:VEVENT',
    `UID:appointment-${a.id}@avitalak.co.il`,
    `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(a.start_ms)}`,
    `DTEND:${stamp(a.end_ms)}`,
    `SUMMARY:${text(title(a))}`,
    `LOCATION:${text(a.address)}`,
    'END:VEVENT', 'END:VCALENDAR', '',
  ].join('\r\n')
}

async function accountPage(c: Context<App>, opts: { error?: string; status?: 400 } = {}) {
  const user = c.get('user')!
  const client = await getClientByEmail(c.env.DB, user.email)
  const all = client ? await forClient(c.env.DB, client.id) : []
  const now = Date.now()
  const upcoming = all.filter((a) => a.status === 'booked' && a.end_ms > now).reverse()
  const past = all.filter((a) => isVisit(a, now))
  const offered = new Set((await visibleTo(c.env.DB, await listTreatments(c.env.DB), user.email)).map((t) => t.id))
  const waiting = client
    ? (await c.env.DB.prepare(
        `SELECT w.id, w.date, w.date_to, t.name FROM waitlist w JOIN treatments t ON t.id = w.treatment_id WHERE w.client_id = ? AND coalesce(w.date_to, w.date) >= ? ORDER BY w.date`,
      ).bind(client.id, toLocal(now).date).all<{ id: number; date: string; date_to: string | null; name: string }>()).results
    : []
  const done = DONE[c.req.query('done') ?? '']
  return c.html(
    <Layout title="האזור שלי" user={user}>
      <section class="panel wide">
        <h1>{client ? `שלום ${client.name}` : 'האזור שלי'}</h1>
        {done && <p class="notice" role="status">{done}</p>}
        {opts.error && <p class="error" role="alert">{opts.error}</p>}
        {client && !client.consent_ms && !client.marketing_opt_in && !client.sms_opt_in && !client.unsubscribed && (
          <form method="post" action="/account/updates" class="policy">
            <p><strong>רוצה לקבל עדכונים ומבצעים מאביטל {smsConfigured(c.env) ? 'במייל וב-SMS' : 'במייל'}?</strong></p>
            <p class="muted">אפשר להסיר את עצמך בכל עת, בקישור שמצורף להודעה.</p>
            <div class="split">
              <button name="answer" value="yes">כן, אשמח</button>
              <button class="ghost" name="answer" value="no">לא, תודה</button>
            </div>
          </form>
        )}
        <h2>התורים הקרובים</h2>
        {upcoming.length === 0 && <p>אין תורים קרובים. <a href="/#book">לקביעת תור</a></p>}
        <ul class="list">
          {upcoming.map((a) => (
            <li>
              <strong>{a.treatment_name}</strong>
              <p>{formatHe(a.start_ms)} · {priceOf(a)}<br />{a.address}</p>
              <div class="choices">
                <a class="button ghost" href={googleLink(a)} target="_blank" rel="noopener">הוספה ליומן Google</a>
                <a class="button ghost" href={`/account/${a.id}/calendar.ics`}>הוספה ליומן בטלפון</a>
              </div>
              {canClientChange(a.start_ms, now) ? (
                <>
                <div class="choices">
                  <a class="button ghost" href={`/account/${a.id}/move`}>שינוי מועד</a>
                  {/* The browser's own popup: it needs no script and changes nothing on the page behind it. */}
                  <button type="button" class="ghost" popovertarget={`cancel-${a.id}`}>ביטול</button>
                </div>
                <div id={`cancel-${a.id}`} popover="auto" class="confirm">
                  <p><strong>בטוחה שאת רוצה לבטל את התור?</strong></p>
                  <p>{a.treatment_name}<br />{formatHe(a.start_ms)}</p>
                  <form method="post" action={`/account/${a.id}/cancel`} class="row">
                    <button class="danger">כן, לבטל</button>
                    <button type="button" class="ghost" popovertarget={`cancel-${a.id}`} popovertargetaction="hide">לא, להשאיר</button>
                  </form>
                </div>
                </>
              ) : (
                <p class="muted">{TOO_LATE} <a href={waLink(CONTACT.phone, 'היי אביטל, לגבי התור שלי: ')}>וואטסאפ</a></p>
              )}
            </li>
          ))}
        </ul>
        {waiting.length > 0 && (
          <>
            <h2>רשימת המתנה</h2>
            <ul class="list">
              {waiting.map((w) => (
                <li class="row">
                  <span>{w.name}, {shortDate(w.date)}{w.date_to && w.date_to !== w.date && ` עד ${shortDate(w.date_to)}`}</span>
                  <form method="post" action={`/account/waitlist/${w.id}/remove`}><button class="ghost">הסרה</button></form>
                </li>
              ))}
            </ul>
          </>
        )}
        {past.length > 0 && (
          <>
            <h2>הטיפולים הקודמים שלך</h2>
            <ul class="history">
              {past.map((a) => (
                <li class="line">
                  <span>{shortDate(toLocal(a.start_ms).date)} · {a.treatment_name} · {priceOf(a)}</span>
                  {offered.has(a.treatment_id) && <a href={`/book/${a.treatment_id}`}>לקבוע שוב</a>}
                </li>
              ))}
            </ul>
          </>
        )}
        <form method="post" action="/logout" class="logout"><button class="ghost">התנתקות</button></form>
      </section>
    </Layout>,
    opts.status ?? 200,
  )
}

/** The signed-in client's own upcoming appointment, or null. */
async function ownAppointment(c: Context<App>): Promise<Appointment | null> {
  const client = await getClientByEmail(c.env.DB, c.get('user')!.email)
  const a = await getAppointment(c.env.DB, Number(c.req.param('id')))
  return client && a && a.client_id === client.id && a.status === 'booked' ? a : null
}

account.get('/account', requireUser, (c) => accountPage(c))

account.post('/account/updates', requireUser, async (c) => {
  // Only what she writes herself looks at this; messages about an appointment always go.
  const yes = (await readForm(c))('answer') === 'yes'
  await c.env.DB.prepare(
    `UPDATE clients SET marketing_opt_in = ?1, sms_opt_in = ?2, unsubscribed = 1 - ?1, consent_ms = ?3
     WHERE email = ?4`,
  )
    .bind(yes ? 1 : 0, yes && smsConfigured(c.env) ? 1 : 0, Date.now(), c.get('user')!.email)
    .run()
  return c.redirect('/account')
})

account.get('/account/:id/calendar.ics', requireUser, async (c) => {
  const a = await ownAppointment(c)
  if (!a) return c.notFound()
  return c.body(calendarFile(a), 200, {
    'content-type': 'text/calendar; charset=utf-8',
    // Inline, so a phone offers to add it rather than to save a file.
    'content-disposition': 'inline; filename="avital.ics"',
  })
})

account.get('/account/:id/move', requireUser, async (c) => {
  const a = await ownAppointment(c)
  if (!a) return c.notFound()
  const now = Date.now()
  if (!canClientChange(a.start_ms, now)) return accountPage(c, { error: TOO_LATE, status: 400 })
  const t = (await getTreatment(c.env.DB, a.treatment_id))!
  const today = toLocal(now).date
  const { horizonDays } = await getSettings(c.env.DB)
  const duration_min = (a.end_ms - a.start_ms) / 60_000
  const open = await openSlots(c.env.DB, { ...t, duration_min, buffer_min: a.buffer_min }, today, addDays(today, horizonDays), now, { exceptId: a.id })
  const asked = c.req.query('date') ?? ''
  const date = open.has(asked) ? asked : (open.keys().next().value ?? today)
  return c.html(
    <Layout title="שינוי מועד" user={c.get('user')}>
      <section class="panel wide">
        <h1>שינוי מועד</h1>
        <p class="center">{a.treatment_name}, כרגע {formatHe(a.start_ms)}</p>
        {c.req.query('taken') && <p class="error" role="alert">השעה הזו כבר לא פנויה. בחרי שעה אחרת.</p>}
        <SlotPicker open={open} date={date} href={(d) => `/account/${a.id}/move?date=${d}`} action={`/account/${a.id}/move`} method="post" submit="שינוי התור" />
      </section>
    </Layout>,
  )
})

account.post('/account/:id/move', requireUser, async (c) => {
  const a = await ownAppointment(c)
  if (!a) return c.notFound()
  const now = Date.now()
  if (!canClientChange(a.start_ms, now)) return accountPage(c, { error: TOO_LATE, status: 400 })
  if (await tooManyChanges(c.env.DB, c.get('user')!.email)) {
    return accountPage(c, { error: `יש הרבה שינויים היום. צרי קשר: ${CONTACT.phone}`, status: 400 })
  }
  const f = await readForm(c)
  const start = Number(f('start'))
  const t = (await getTreatment(c.env.DB, a.treatment_id))!
  const duration_min = (a.end_ms - a.start_ms) / 60_000
  if (
    !(await isOpen(c.env.DB, { ...t, duration_min, buffer_min: a.buffer_min }, start, now, a.id)) ||
    (await takenInCalendar(c.env, start, start + (duration_min + a.buffer_min) * 60_000)) ||
    !(await move(c.env.DB, a.id, start))
  ) {
    return c.redirect(`/account/${a.id}/move?taken=1`)
  }
  await notify(c.env, 'moved', a.id, true)
  await onFreed(c.env, a)
  sendSoon(c)
  return c.redirect('/account?done=moved')
})

account.post('/account/:id/cancel', requireUser, async (c) => {
  const a = await ownAppointment(c)
  if (!a) return c.notFound()
  if (!canClientChange(a.start_ms, Date.now())) return accountPage(c, { error: TOO_LATE, status: 400 })
  await setStatus(c.env.DB, a.id, 'cancelled')
  await recordAppointment(c.env.DB, 'cancelled', a.id)
  await notify(c.env, 'cancelled', a.id, true)
  await onFreed(c.env, a)
  sendSoon(c)
  return c.redirect('/account?done=cancelled')
})

account.post('/account/waitlist/:id/remove', requireUser, async (c) => {
  const client = await getClientByEmail(c.env.DB, c.get('user')!.email)
  if (client) {
    await c.env.DB.prepare('DELETE FROM waitlist WHERE id = ? AND client_id = ?').bind(Number(c.req.param('id')), client.id).run()
  }
  return c.redirect('/account')
})
