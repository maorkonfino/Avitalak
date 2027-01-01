import { Hono, type Context } from 'hono'
import { requestCode, verifyCode } from '../auth/codes'
import { requireUser } from '../auth/guard'
import { startSession } from '../auth/session'
import { takenInCalendar } from '../calendar/google'
import { addressOf } from '../db/addresses'
import { recordAppointment } from '../db/activity'
import { book } from '../db/appointments'
import { visit, type Answer } from '../db/first-visit'
import { getClientByEmail, normalizeEmail, upsertClientByEmail, type Client } from '../db/clients'
import { isOpen, openSlots } from '../db/open'
import { getSettings } from '../db/schedule'
import { mayBook } from '../db/permanent'
import { getTreatment, type Treatment } from '../db/treatments'
import type { App } from '../env'
import { CANCEL_POLICY, CONTACT, duration, waLink, priceOf } from '../lib/text'
import { addDays, formatHe, toLocal } from '../lib/time'
import { inPart, isPart, MAX_RANGE_DAYS, PARTS, type Part } from '../lib/waitlist'
import { announceSignUp, notify, sendSoon, tooManyChanges } from '../mail/jobs'
import { smsConfigured } from '../mail/sms'
import { clientIp, localPath, readForm, validDate, validEmail } from './forms'
import { Layout } from './layout'
import { CodeForm, SlotPicker } from './parts'
import { fullName, isComplete, profileError, profileOf, ProfileFields, readProfile, type Profile } from './profile'

export const booking = new Hono<App>()

const TAKEN = 'השעה הזו כבר לא פנויה. בחרי שעה אחרת.'
const MAX_UPCOMING = 4
const MAX_WAITING = 5
/** How many already-free times are shown to someone asking to wait. */
const OFFERED = 6
const BUSY_DAY = `יש הרבה שינויים היום. לקביעה נוספת צרי קשר: ${CONTACT.phone}`
const TOO_MANY = `יש לך כבר ${MAX_UPCOMING} תורים קרובים. לתור נוסף צרי קשר: ${CONTACT.phone}`

// Ahead of every booking step, so none of them has to remember it.
booking.use('/book/:id/*', async (c, next) => {
  const t = await getTreatment(c.env.DB, Number(c.req.param('id')))
  const user = c.get('user')
  if (t && !(await mayBook(c.env.DB, t, user?.email))) {
    // Signed out, she may well be a regular who followed a link.
    return user ? c.notFound() : c.redirect(`/login?next=/book/${t.id}`)
  }
  return next()
})

async function findTreatment(c: Context<App>): Promise<Treatment | null> {
  const t = await getTreatment(c.env.DB, Number(c.req.param('id')))
  return t?.active ? t : null
}

/** Shown before any times, since the answer decides which of them have room. */
function FirstVisitQuestion({ t, user, date, error }: { t: Treatment; user: App['Variables']['user']; date?: string; error?: string }) {
  const answer = (first: Answer) => `/book/${t.id}?${date && validDate(date) ? `date=${date}&` : ''}first=${first}`
  return (
    <Layout title={t.name} user={user}>
      <section class="panel">
        <h1>{t.name}</h1>
        {error && <p class="error" role="alert">{error}</p>}
        <p class="center"><strong>זו הפעם הראשונה שלך בטיפול פנים אצלי?</strong></p>
        <p class="row answers">
          <a class="button" href={answer('1')}>כן, פעם ראשונה</a>
          <a class="button ghost" href={answer('0')}>לא, כבר הייתי</a>
        </p>
      </section>
    </Layout>
  )
}

async function picker(c: Context<App>, base: Treatment, opts: { date?: string; error?: string; notice?: string; free?: number[]; first?: string } = {}) {
  const user = c.get('user')
  const client = user ? await getClientByEmail(c.env.DB, user.email) : null
  const { ask, first, treatment: t } = await visit(c.env.DB, base, client?.id, opts.first ?? '')
  if (ask) return c.html(<FirstVisitQuestion t={t} user={user} date={opts.date} error={opts.error} />)
  const query = first ? `&first=${first}` : ''
  const carry: Record<string, string> = first ? { first } : {}
  const now = Date.now()
  const today = toLocal(now).date
  const { horizonDays } = await getSettings(c.env.DB)
  const open = await openSlots(c.env.DB, t, today, addDays(today, horizonDays), now)
  const date = opts.date && open.has(opts.date) ? opts.date : (open.keys().next().value ?? today)
  const address = await addressOf(c.env.DB, t.address_id)
  return c.html(
    <Layout title={t.name} user={user}>
      <section class="panel wide">
        <h1>{t.name}</h1>
        <p class="center">{duration(t.duration_min)} · {priceOf(t)}</p>
        <p class="center">{address}</p>
        {t.description && <p class="pre">{t.description}</p>}
        {opts.error && <p class="error" role="alert">{opts.error}</p>}
        {opts.notice && <p class="notice" role="status">{opts.notice}</p>}
        {opts.free && (
          <div class="notice" role="status">
            <p>יש כבר שעות פנויות בזמן שביקשת, אפשר לקבוע עכשיו:</p>
            <ul>{opts.free.map((ms) => <li><a href={`/book/${t.id}/details?start=${ms}${query}`}>{formatHe(ms)}</a></li>)}</ul>
          </div>
        )}
        <SlotPicker open={open} date={date} href={(d) => `/book/${t.id}?date=${d}${query}`} action={`/book/${t.id}/details`} method="get" submit="המשך" hidden={carry} />
        <details class="waitlist">
          <summary>לא מצאת מועד מתאים? הצטרפי לרשימת ההמתנה</summary>
          {user ? (
            <form method="post" action="/waitlist">
              <input type="hidden" name="treatment" value={String(t.id)} />
              {first && <input type="hidden" name="first" value={first} />}
              <label>מתאריך<input type="date" name="date" min={today} max={addDays(today, horizonDays)} required /></label>
              <label>עד תאריך (לא חובה)<input type="date" name="dateTo" min={today} max={addDays(today, horizonDays)} /></label>
              <label>באיזו שעה נוח לך
                <select name="part">{Object.entries(PARTS).map(([key, p]) => <option value={key}>{p.label}</option>)}</select>
              </label>
              {!isComplete(client) && <ProfileFields values={profileOf(client)} />}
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

function DetailsPage({ t, address, start, client, email, user, error, sms, typed, first }: {
  first: Answer
  /** What was just sent, so a mistake does not cost retyping. */
  typed?: Profile; sms: boolean; t: Treatment; address: string; start: number; client: Client | null; email: string; user: App['Variables']['user']; error?: string
}) {
  return (
    <Layout title="פרטים" user={user}>
      <section class="panel">
        <h1>הפרטים שלך</h1>
        <p class="notice">{t.name} · {formatHe(start)} · {priceOf(t)}<br />{address}</p>
        {error && <p class="error" role="alert">{error}</p>}
        <form method="post" action={`/book/${t.id}/details`}>
          <input type="hidden" name="start" value={String(start)} />
          {first && <input type="hidden" name="first" value={first} />}
          <ProfileFields values={typed ?? profileOf(client)} />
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
  if (!c.get('user')) {
    return c.html(
      <Layout title={t.name} user={null}>
        <section class="panel center">
          <h1>{t.name}</h1>
          <p>{duration(t.duration_min)} · {priceOf(t)}</p>
          <p>{await addressOf(c.env.DB, t.address_id)}</p>
          {t.description && <p class="pre">{t.description}</p>}
          <p class="notice"><strong>כדי לקבוע תור צריך להתחבר.</strong><br />בלי סיסמה: נשלח קוד לדוא"ל. גם לקוחות חדשות.</p>
          <p><a class="button" href={`/login?next=/book/${t.id}`}>להתחברות</a></p>
        </section>
      </Layout>,
    )
  }
  return picker(c, t, { first: c.req.query('first'), date: c.req.query('date'), notice: c.req.query('waiting') ? 'נרשמת לרשימת ההמתנה.' : undefined })
})

booking.get('/book/:id/details', async (c) => {
  const t = await findTreatment(c)
  if (!t) return c.notFound()
  const start = Number(c.req.query('start'))
  const user = c.get('user')
  if (!user) return c.redirect(`/login?next=/book/${t.id}`)
  const client = user ? await getClientByEmail(c.env.DB, user.email) : null
  const v = await visit(c.env.DB, t, client?.id, c.req.query('first') ?? '')
  if (v.ask) return picker(c, t)
  if (!(await isOpen(c.env.DB, v.treatment, start, Date.now()))) return picker(c, t, { error: TAKEN, first: v.first })
  return c.html(<DetailsPage first={v.first} sms={smsConfigured(c.env)} t={t} address={await addressOf(c.env.DB, t.address_id)} start={start} client={client} email={user?.email ?? ''} user={user} />)
})

/** Reads and checks the details form; the same fields come back with the code. */
async function readDetails(c: Context<App>) {
  const f = await readForm(c)
  const user = c.get('user')
  const profile = readProfile(f)
  const d = {
    start: Number(f('start')),
    first: f('first'),
    profile,
    name: fullName(profile),
    phone: profile.phone,
    email: normalizeEmail(user?.email ?? f('email')),
    optIn: f('optin') === 'on',
    // Undefined while the box is not shown, so a standing answer is left as it is.
    smsOptIn: smsConfigured(c.env) ? f('smsOptin') === 'on' : undefined,
  }
  const error = profileError(profile) ? profileError(profile)
    : !validEmail(d.email) ? 'כתובת הדוא"ל לא תקינה.'
    : f('policy') !== 'on' ? 'יש לאשר את מדיניות הביטולים.'
    : ''
  return { ...d, error, code: f('code') }
}

type Details = Awaited<ReturnType<typeof readDetails>>

const carried = (d: Details) => ({
  start: String(d.start), first_name: d.profile.first, last_name: d.profile.last, phone: d.phone, email: d.email, policy: 'on', optin: d.optIn ? 'on' : '', smsOptin: d.smsOptIn ? 'on' : '', first: d.first,
})

async function complete(c: Context<App>, base: Treatment, d: Details) {
  const client = await upsertClientByEmail(c.env.DB, d, !!c.get('user'))
  await announceSignUp(c.env, d.email)
  const v = await visit(c.env.DB, base, client.id, d.first)
  if (v.ask) return picker(c, base)
  const t = v.treatment
  if (await tooManyChanges(c.env.DB, d.email)) return picker(c, base, { error: BUSY_DAY, first: v.first })
  if (!(await isOpen(c.env.DB, t, d.start, Date.now()))) return picker(c, base, { error: TAKEN, date: toLocal(d.start).date, first: v.first })
  if (await takenInCalendar(c.env, d.start, d.start + (t.duration_min + (t.buffer_min ?? 0)) * 60_000)) {
    return picker(c, base, { error: TAKEN, date: toLocal(d.start).date, first: v.first })
  }
  const id = await book(c.env.DB, { clientId: client.id, treatment: t, startMs: d.start, maxUpcoming: MAX_UPCOMING })
  if (!id) {
    const free = await isOpen(c.env.DB, t, d.start, Date.now())
    return picker(c, base, { error: free ? TOO_MANY : TAKEN, date: toLocal(d.start).date, first: v.first })
  }
  await c.env.DB.prepare('DELETE FROM waitlist WHERE client_id = ?1 AND treatment_id = ?2 AND date <= ?3 AND coalesce(date_to, date) >= ?3')
    .bind(client.id, t.id, toLocal(d.start).date)
    .run()
  await recordAppointment(c.env.DB, 'booked', id)
  await notify(c.env, 'booked', id, true)
  sendSoon(c)
  return c.redirect('/account?done=booked')
}

booking.post('/book/:id/details', async (c) => {
  const t = await findTreatment(c)
  if (!t) return c.notFound()
  const d = await readDetails(c)
  const user = c.get('user')
  const client = user ? await getClientByEmail(c.env.DB, user.email) : null
  const v = await visit(c.env.DB, t, client?.id, d.first)
  if (v.ask) return picker(c, t)
  if (d.error) {
    return c.html(<DetailsPage first={v.first} sms={smsConfigured(c.env)} t={t} address={await addressOf(c.env.DB, t.address_id)} start={d.start} client={client} email={d.email} user={user} error={d.error} typed={d.profile} />, 400)
  }
  if (!(await isOpen(c.env.DB, v.treatment, d.start, Date.now()))) return picker(c, t, { error: TAKEN, first: v.first })
  if (user) return complete(c, t, d)

  const sent = await requestCode(c.env, d.email, clientIp(c), Date.now())
  if (!sent.ok && sent.reason === 'limit') {
    return picker(c, t, { first: v.first, error: `לא הצלחנו לשלוח קוד כרגע. אפשר לקבוע בוואטסאפ: ${CONTACT.phone}` })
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
  if (d.error) return picker(c, t, { error: d.error, first: d.first })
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
  if (!t?.active || !(await mayBook(c.env.DB, t, user.email))) return c.notFound()
  let client = await getClientByEmail(c.env.DB, user.email)
  const v = await visit(c.env.DB, t, client?.id, f('first'))
  if (v.ask) return picker(c, t)
  const first = v.first
  const date = f('date')
  const today = toLocal(Date.now()).date
  const { horizonDays } = await getSettings(c.env.DB)
  if (!validDate(date) || date < today || date > addDays(today, horizonDays)) return picker(c, t, { first, error: 'בחרי תאריך קרוב.' })
  const dateTo = f('dateTo') || date
  if (!validDate(dateTo) || dateTo < date || dateTo > addDays(date, MAX_RANGE_DAYS)) {
    return picker(c, t, { first, error: `טווח התאריכים צריך להיות עד ${MAX_RANGE_DAYS} ימים.` })
  }
  const part: Part = isPart(f('part')) ? (f('part') as Part) : 'any'
  // Emails go out only when a time frees up, so waiting for one that is free now would be waiting for nothing.
  const open = await openSlots(c.env.DB, v.treatment, date, dateTo, Date.now())
  const free = [...open.values()].flat().filter((ms) => inPart(ms, part)).slice(0, OFFERED)
  if (free.length) return picker(c, t, { first, free, date: toLocal(free[0]!).date })
  if (!client || !isComplete(client)) {
    const profile = readProfile(f)
    const error = profileError(profile)
    if (error) return picker(c, t, { first, error })
    client = await upsertClientByEmail(c.env.DB, { email: user.email, name: fullName(profile), phone: profile.phone })
  }
  const added = await c.env.DB.prepare(
    `INSERT INTO waitlist (client_id, treatment_id, date, created_at, date_to, part, first_visit)
     SELECT ?1, ?2, ?3, ?4, ?7, ?8, ?9 WHERE (SELECT count(*) FROM waitlist WHERE client_id = ?1 AND coalesce(date_to, date) >= ?5) < ?6
     ON CONFLICT (client_id, treatment_id, date) DO UPDATE SET date_to = excluded.date_to, part = excluded.part, first_visit = excluded.first_visit`,
  )
    .bind(client.id, t.id, date, Date.now(), today, MAX_WAITING, dateTo, part, first === '1' ? 1 : 0)
    .run()
  if (!added.meta.changes) {
    const already = await c.env.DB.prepare('SELECT 1 AS x FROM waitlist WHERE client_id = ? AND treatment_id = ? AND date = ?')
      .bind(client.id, t.id, date)
      .first()
    if (!already) return picker(c, t, { first, error: `אפשר להמתין ל-${MAX_WAITING} מועדים לכל היותר.` })
  }
  return c.redirect(localPath(`/book/${t.id}?waiting=1${first ? `&first=${first}` : ''}`))
})
