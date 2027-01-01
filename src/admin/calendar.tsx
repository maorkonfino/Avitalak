import { Hono, type Context } from 'hono'
import { firstVisitMinutes, longer } from '../db/first-visit'
import { between, book, followUps, getAppointment, move, reopen, setStatus } from '../db/appointments'
import { createClient, getClientByEmail, normalizeEmail, type Client, getClient } from '../db/clients'
import { getHours } from '../db/schedule'
import { getTreatment, listTreatments } from '../db/treatments'
import type { App } from '../env'
import { duration, waLink, priceOf } from '../lib/text'
import { addDays, formatHe, toLocal, toUtc } from '../lib/time'
import { gmailConnection } from '../mail/gmail'
import { notify, onFreed, sendSoon } from '../mail/jobs'
import { readForm, validDate, validEmail, validName, validPhone } from '../pages/forms'
import { clock } from '../pages/parts'
import { Grid } from './grid'
import { AdminLayout, NoteForm, TimeSelect, shortDate, toClock, toMinutes } from './layout'

export const calendar = new Hono<App>()

const TAKEN = 'הזמן הזה חופף לתור אחר.'
const STATUS = { booked: '', cancelled: 'בוטל', done: 'בוצע', no_show: 'לא הגיעה' }
const weekdayName = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'numeric' })
const dayName = (date: string) => weekdayName.format(new Date(`${date}T00:00:00Z`))

const range = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', day: 'numeric', month: 'long' })
const utc = (date: string) => new Date(`${date}T00:00:00Z`)
const weekday = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', weekday: 'narrow' })

/** Drawn, not typed: browsers flip the ‹ › characters in Hebrew text. */
const Chevron = ({ to }: { to: 'left' | 'right' }) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" aria-hidden="true">
    <path d={to === 'right' ? 'M9 5l7 7-7 7' : 'M15 5l-7 7 7 7'} />
  </svg>
)

calendar.get('/admin', async (c) => {
  const today = toLocal(Date.now()).date
  const asked = c.req.query('date') ?? ''
  const date = validDate(asked) ? asked : today
  const day = c.req.query('view') === 'day'
  const first = day ? date : addDays(date, -utc(date).getUTCDay())
  const week = Array.from({ length: day ? 1 : 7 }, (_, i) => addDays(first, i))
  const from = toUtc(first, 0)
  const to = toUtc(addDays(first, week.length), 0)
  const appointments = await between(c.env.DB, from, to)
  const google = await c.env.DB.prepare('SELECT start_ms, end_ms FROM calendar_busy WHERE start_ms < ?2 AND end_ms > ?1')
    .bind(from, to)
    .all<{ start_ms: number; end_ms: number }>()
  const { weekly, overrides } = await getHours(c.env.DB, first, week.at(-1)!)
  const cancelled = appointments.filter((a) => a.status === 'cancelled')
  const gmail = await gmailConnection(c.env.DB)
  const waiting = await followUps(c.env.DB, Date.now())

  const link = (d: string) => `/admin?date=${d}${day ? '&view=day' : ''}`
  const step = day ? 1 : 7
  const title = day ? dayName(date) : range.formatRange(utc(week[0]!), utc(week.at(-1)!))
  return c.html(
    <AdminLayout title="יומן" user={c.get('user')} bare>
      {!!gmail?.broken && (
        <p class="error" role="alert">האתר לא מצליח לשלוח דוא"ל. <a href="/connect-gmail">לאשר מחדש את Gmail</a></p>
      )}
      {waiting.length > 0 && (
        <section class="notice">
          <strong>לקבוע המשך טיפול:</strong>
          {waiting.map((w) => (
            <div class="follow">
              <span>{w.client_name} · {w.treatment_name}<br /><small>טיפול ראשון ב-{shortDate(toLocal(w.start_ms).date)}</small></span>
              <a class="button" href={`/admin/appointments/new?follow=${w.id}`}>לקביעה</a>
              <form method="post" action={`/admin/appointments/${w.id}/no-follow-up`}><button class="ghost">לא צריך</button></form>
            </div>
          ))}
        </section>
      )}
      <div class="cal-bar">
        <h1>{title}</h1>
        <div class="cal-nav">
          {/* Right to left, so the arrow pointing right goes back in time. */}
          <a class="icon" href={link(addDays(date, -step))} aria-label="הקודם"><Chevron to="right" /></a>
          <a class="today" href={link(today)}>היום</a>
          <a class="icon" href={link(addDays(date, step))} aria-label="הבא"><Chevron to="left" /></a>
        </div>
        <a class="button" href={`/admin/appointments/new?date=${date < today ? today : date}`}>+ תור</a>
      </div>
      {day && <p class="cal-back"><a href={`/admin?date=${date}`}>חזרה לשבוע</a></p>}
      <Grid
        days={week.map((d) => ({
          date: d,
          weekday: weekday.format(utc(d)),
          number: utc(d).getUTCDate(),
          today: d === today,
          href: day ? undefined : `/admin?date=${d}&view=day`,
        }))}
        appointments={appointments}
        google={google.results}
        weekly={weekly}
        overrides={overrides}
      />
      <script src="/drag.js" defer />
      {cancelled.length > 0 && (
        <details class="cal-cancelled">
          <summary>תורים שבוטלו ({cancelled.length})</summary>
          <ul>{cancelled.map((a) => <li><a href={`/admin/appointments/${a.id}`}>{formatHe(a.start_ms)} · {a.client_name} · {a.treatment_name}</a></li>)}</ul>
        </details>
      )}
    </AdminLayout>,
  )
})

async function newPage(c: Context<App>, q: { treatment?: string; date?: string; time?: string; name?: string; phone?: string; email?: string; firstVisit?: string; clientId?: string }, error?: string, status: 200 | 400 | 409 = 200) {
  const treatments = await listTreatments(c.env.DB, { includeHidden: true })
  const { results: clients } = await c.env.DB.prepare('SELECT id, name, phone, email FROM clients ORDER BY name')
    .all<{ id: number; name: string; phone: string; email: string | null }>()
  const date = q.date && validDate(q.date) ? q.date : toLocal(Date.now()).date
  return c.html(
    <AdminLayout title="תור חדש" user={c.get('user')} error={error}>
      <form method="post" action="/admin/appointments" class="panel card-form">
        <div class="fields">
          <label>תאריך<input type="date" name="date" value={date} required /></label>
          <label>שעה<TimeSelect name="time" value={q.time} required /></label>
        </div>
        <label>טיפול
          <select name="treatment" required>
            <option value="">בחרי</option>
            {treatments.map((x) => <option value={String(x.id)} selected={String(x.id) === q.treatment}>{x.name} · {duration(x.duration_min)}</option>)}
          </select>
        </label>
        <label class="check"><input type="checkbox" name="firstVisit" checked={q.firstVisit === 'on'} />פעם ראשונה בטיפול פנים (תוספת 30 דקות)</label>
        <div class="picks" data-clients>
          <span>לקוחה מהרשימה</span>
          <details>
            <summary>{clients.find((x) => String(x.id) === q.clientId)?.name ?? 'בחירת לקוחה'}</summary>
            <input type="search" placeholder="חיפוש לפי שם או טלפון" aria-label="חיפוש לקוחה" autocomplete="off" />
            <div>
              {clients.map((x) => (
                <button type="button" class="option" data-id={String(x.id)} data-name={x.name} data-phone={x.phone} data-email={x.email ?? ''}>
                  {x.name} <small dir="ltr">{x.phone}</small>
                </button>
              ))}
            </div>
          </details>
        </div>
        <input type="hidden" name="clientId" value={q.clientId ?? ''} />
        <p class="muted">לקוחה חדשה? פשוט מלאי את הפרטים.</p>
        <label>שם<input name="name" value={q.name ?? ''} required maxlength={80} /></label>
        <label>טלפון<input name="phone" type="tel" value={q.phone ?? ''} required /></label>
        <label>דוא"ל (לא חובה)<input name="email" type="email" value={q.email ?? ''} /></label>
        <button>קביעת התור</button>
        <p class="center"><a href={`/admin?date=${date}`}>חזרה ליומן</a></p>
      </form>
    </AdminLayout>,
    status,
  )
}

/** The second session is usually a few weeks on; she changes the date as she likes. */
const FOLLOW_UP_AFTER_DAYS = 35

calendar.get('/admin/appointments/new', async (c) => {
  // Only the appointment's number travels in the address; the client's details are looked up here.
  const follow = Number(c.req.query('follow'))
  const [first] = follow ? await followUps(c.env.DB, Date.now(), follow) : []
  if (!first) return newPage(c, c.req.query())
  const later = addDays(toLocal(first.start_ms).date, FOLLOW_UP_AFTER_DAYS)
  const today = toLocal(Date.now()).date
  return newPage(c, {
    treatment: String(first.treatment_id),
    date: later > today ? later : today,
    name: first.client_name,
    phone: first.client_phone,
    email: first.client_email ?? '',
  })
})

calendar.post('/admin/appointments/:id/no-follow-up', async (c) => {
  await c.env.DB.prepare('UPDATE appointments SET no_follow_up = 1 WHERE id = ?').bind(Number(c.req.param('id'))).run()
  return c.redirect('/admin')
})

async function findOrCreateClient(db: D1Database, d: { name: string; phone: string; email: string }): Promise<Client> {
  if (d.email) {
    const byEmail = await getClientByEmail(db, d.email)
    if (byEmail) return byEmail
  }
  const digits = d.phone.replace(/\D/g, '')
  const byPhone = await db
    .prepare(`SELECT * FROM clients WHERE replace(replace(replace(replace(replace(phone,'-',''),' ',''),'+',''),'(',''),')','') = ? LIMIT 1`)
    .bind(digits)
    .first<Client>()
  return byPhone ?? createClient(db, { name: d.name, phone: d.phone, email: d.email || undefined })
}

calendar.post('/admin/appointments', async (c) => {
  const f = await readForm(c)
  const q = { treatment: f('treatment'), date: f('date'), time: f('time'), name: f('name'), phone: f('phone'), email: f('email'), firstVisit: f('firstVisit'), clientId: f('clientId') }
  const t = await getTreatment(c.env.DB, Number(q.treatment))
  const minutes = toMinutes(f('time'))
  const d = { name: f('name'), phone: f('phone'), email: normalizeEmail(f('email')) }
  // One chosen from the list is used as they are, whatever their card lacks.
  const chosen = Number(q.clientId) > 0 ? await getClient(c.env.DB, Number(q.clientId)) : null
  const badDetails = !chosen && (!validName(d.name) || !validPhone(d.phone) || (!!d.email && !validEmail(d.email)))
  if (!t || !validDate(q.date) || minutes === null || badDetails) {
    return newPage(c, q, 'חסרים פרטים או שאחד מהם לא תקין.', 400)
  }
  const client = chosen ?? (await findOrCreateClient(c.env.DB, d))
  const id = await book(c.env.DB, {
    clientId: client.id,
    // The box does nothing for a category that takes no longer the first time.
    treatment: q.firstVisit === 'on' ? longer(t, await firstVisitMinutes(c.env.DB, t)) : t,
    startMs: toUtc(q.date, minutes),
  })
  if (!id) return newPage(c, q, TAKEN, 409)
  await notify(c.env, 'booked', id, false)
  sendSoon(c)
  return c.redirect(`/admin?date=${q.date}`)
})

// Before it starts, marking attendance would free the time for someone else by mistake.
const started = (a: { start_ms: number }) => a.start_ms <= Date.now()

async function detail(c: Context<App>, error?: string, status: 200 | 409 = 200) {
  const a = await getAppointment(c.env.DB, Number(c.req.param('id')))
  if (!a) return c.notFound()
  const { date, minutes } = toLocal(a.start_ms)
  const act = (value: string, label: string, cls = 'ghost') => (
    <form method="post" action={`/admin/appointments/${a.id}/status`}>
      <input type="hidden" name="status" value={value} />
      <button class={cls}>{label}</button>
    </form>
  )
  return c.html(
    <AdminLayout title="יומן" user={c.get('user')} error={error}>
      <section class="panel">
        <h2><a href={`/admin/clients/${a.client_id}`}>{a.client_name}</a></h2>
        <p>{a.treatment_name} · {priceOf(a)}<br />{formatHe(a.start_ms)} {STATUS[a.status]}<br />{a.address}</p>
        {a.status === 'booked' && !started(a) && (
          a.confirmed_start === a.start_ms
            ? <p class="notice">✓ אישרה הגעה</p>
            : <p class="muted center">עדיין לא אישרה הגעה</p>
        )}
        <div class="split">
          <a class="button" href={waLink(a.client_phone, `היי ${a.client_name}, לגבי התור שלך ב-${formatHe(a.start_ms)}: `)}>וואטסאפ</a>
          <a class="button ghost" href={`tel:${a.client_phone}`}>{a.client_phone}</a>
        </div>
        {a.status !== 'cancelled' && (
          <>
            <div class="split">
              {started(a) && a.status !== 'done' && act('done', 'בוצע')}
              {started(a) && a.status !== 'no_show' && act('no_show', 'לא הגיעה')}
              {a.status !== 'booked' && act('booked', 'ביטול הסימון')}
              {a.status === 'booked' && (
                <details>
                  <summary class="button ghost">ביטול התור</summary>
                  {act('cancelled', 'כן, לבטל', 'danger')}
                </details>
              )}
            </div>
            {a.status === 'booked' && (
              <form method="post" action={`/admin/appointments/${a.id}/move`} class="fields">
                <label>תאריך<input type="date" name="date" value={date} required /></label>
                <label>שעה<TimeSelect name="time" value={toClock(minutes)} required /></label>
                <button class="ghost">העברה</button>
              </form>
            )}
          </>
        )}
        <NoteForm id={a.id} note={a.note} />
        <p><a href={`/admin?date=${date}`}>חזרה ליום {shortDate(date)}</a></p>
      </section>
    </AdminLayout>,
    status,
  )
}

calendar.get('/admin/appointments/:id', (c) => detail(c))

calendar.post('/admin/appointments/:id/move', async (c) => {
  const a = await getAppointment(c.env.DB, Number(c.req.param('id')))
  if (!a || a.status !== 'booked') return c.notFound()
  const f = await readForm(c)
  const minutes = toMinutes(f('time'))
  if (!validDate(f('date')) || minutes === null) return detail(c, 'תאריך או שעה לא תקינים.', 409)
  const start = toUtc(f('date'), minutes)
  if (!(await move(c.env.DB, a.id, start))) return detail(c, TAKEN, 409)
  await notify(c.env, 'moved', a.id, false)
  await onFreed(c.env, a)
  sendSoon(c)
  return c.redirect(`/admin/appointments/${a.id}`)
})

calendar.post('/admin/appointments/:id/status', async (c) => {
  const a = await getAppointment(c.env.DB, Number(c.req.param('id')))
  if (!a) return c.notFound()
  const next = (await readForm(c))('status')
  // A cancelled appointment stays cancelled: its time may already belong to someone else.
  if (a.status === 'booked' && next === 'cancelled') {
    await setStatus(c.env.DB, a.id, 'cancelled')
    await notify(c.env, 'cancelled', a.id, false)
    await onFreed(c.env, a)
    sendSoon(c)
  } else if (a.status !== 'cancelled' && (next === 'done' || next === 'no_show') && started(a)) {
    await setStatus(c.env.DB, a.id, next)
  } else if (next === 'booked' && a.status !== 'booked' && a.status !== 'cancelled') {
    if (!(await reopen(c.env.DB, a.id))) return detail(c, TAKEN, 409)
  }
  return c.redirect(`/admin/appointments/${a.id}`)
})

calendar.post('/admin/appointments/:id/note', async (c) => {
  const a = await getAppointment(c.env.DB, Number(c.req.param('id')))
  if (!a) return c.notFound()
  const f = await readForm(c)
  await c.env.DB.prepare('UPDATE appointments SET note = ? WHERE id = ?').bind(f('note').slice(0, 500), a.id).run()
  return c.redirect(f('back') === 'client' ? `/admin/clients/${a.client_id}` : `/admin/appointments/${a.id}`)
})
