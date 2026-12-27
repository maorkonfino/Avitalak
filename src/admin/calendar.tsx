import { Hono, type Context } from 'hono'
import { between, book, getAppointment, move, reopen, setStatus, type AppointmentWithClient } from '../db/appointments'
import { createClient, getClientByEmail, normalizeEmail, type Client } from '../db/clients'
import { openSlots } from '../db/open'
import { getSettings } from '../db/schedule'
import { getTreatment, listTreatments } from '../db/treatments'
import type { App } from '../env'
import { price, waLink } from '../lib/text'
import { addDays, formatHe, toLocal, toUtc } from '../lib/time'
import { notify, onFreed, sendSoon } from '../mail/jobs'
import { readForm, validDate, validEmail, validName, validPhone } from '../pages/forms'
import { clock } from '../pages/parts'
import { AdminLayout, NoteForm, shortDate, toClock, toMinutes } from './layout'

export const calendar = new Hono<App>()

const TAKEN = 'הזמן הזה חופף לתור אחר.'
const STATUS = { booked: '', cancelled: 'בוטל', done: 'בוצע', no_show: 'לא הגיעה' }
const weekdayName = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'numeric' })
const dayName = (date: string) => weekdayName.format(new Date(`${date}T00:00:00Z`))

function Row({ a }: { a: AppointmentWithClient }) {
  return (
    <li class={a.status === 'cancelled' ? 'cancelled' : ''}>
      <a href={`/admin/appointments/${a.id}`}>
        <strong>{clock(a.start_ms)}–{clock(a.end_ms)}</strong> {a.client_name}
      </a>
      <div>{a.treatment_name}{a.status !== 'booked' && ` · ${STATUS[a.status]}`}</div>
    </li>
  )
}

calendar.get('/admin', async (c) => {
  const today = toLocal(Date.now()).date
  const asked = c.req.query('date') ?? ''
  const date = validDate(asked) ? asked : today
  const week = c.req.query('view') === 'week'
  const first = week ? addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay()) : date
  const days = Array.from({ length: week ? 7 : 1 }, (_, i) => addDays(first, i))
  const list = await between(c.env.DB, toUtc(first, 0), toUtc(addDays(first, days.length), 0))
  const link = (d: string, view = week ? 'week' : 'day') => `/admin?date=${d}&view=${view}`
  return c.html(
    <AdminLayout title="יומן" user={c.get('user')}>
      <div class="row">
        <a class="button ghost" href={link(addDays(date, week ? -7 : -1))}>הקודם</a>
        <a class="button ghost" href={link(today)}>היום</a>
        <a class="button ghost" href={link(addDays(date, week ? 7 : 1))}>הבא</a>
        <a class="button ghost" href={link(date, week ? 'day' : 'week')}>{week ? 'תצוגת יום' : 'תצוגת שבוע'}</a>
        <a class="button" href={`/admin/appointments/new?date=${date}`}>+ תור חדש</a>
        <form method="get" action="/admin" class="row">
          <input type="date" name="date" value={date} aria-label="מעבר לתאריך" />
          <button class="ghost">מעבר</button>
        </form>
      </div>
      <div class={week ? 'week' : ''}>
        {days.map((d) => {
          const items = list.filter((a) => toLocal(a.start_ms).date === d)
          return (
            <section>
              <h3>{week ? <a href={link(d, 'day')}>{dayName(d)}</a> : dayName(d)}</h3>
              {items.length === 0 ? <p class="muted">אין תורים</p> : <ul class="list">{items.map((a) => <Row a={a} />)}</ul>}
            </section>
          )
        })}
      </div>
    </AdminLayout>,
  )
})

async function newPage(c: Context<App>, q: { treatment?: string; date?: string }, error?: string, status: 200 | 400 | 409 = 200) {
  const treatments = await listTreatments(c.env.DB, { includeHidden: true })
  const t = treatments.find((x) => x.id === Number(q.treatment))
  const date = q.date && validDate(q.date) ? q.date : toLocal(Date.now()).date
  const times = t ? ((await openSlots(c.env.DB, t, date, date, Date.now(), { admin: true })).get(date) ?? []) : []
  return c.html(
    <AdminLayout title="יומן" user={c.get('user')} error={error}>
      <form method="get" action="/admin/appointments/new" class="fields">
        <label>טיפול
          <select name="treatment" required>
            <option value="">בחרי</option>
            {treatments.map((x) => <option value={String(x.id)} selected={x.id === t?.id}>{x.name}</option>)}
          </select>
        </label>
        <label>תאריך<input type="date" name="date" value={date} required /></label>
        <button class="ghost">הצגת שעות</button>
      </form>
      {t && (
        <form method="post" action="/admin/appointments" class="panel">
          <input type="hidden" name="treatment" value={String(t.id)} />
          <input type="hidden" name="date" value={date} />
          <label>שעה
            <input type="time" name="time" list="free" required />
          </label>
          <datalist id="free">{times.map((ms) => <option value={clock(ms)} />)}</datalist>
          <p class="muted">פנוי: {times.length ? times.map(clock).join(', ') : 'אין שעות פנויות לפי שעות הפעילות'}</p>
          <label>שם<input name="name" required maxlength={80} /></label>
          <label>טלפון<input name="phone" type="tel" required /></label>
          <label>דוא"ל (לא חובה)<input name="email" type="email" /></label>
          <button>קביעת התור</button>
        </form>
      )}
    </AdminLayout>,
    status,
  )
}

calendar.get('/admin/appointments/new', (c) => newPage(c, c.req.query()))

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
  const q = { treatment: f('treatment'), date: f('date') }
  const t = await getTreatment(c.env.DB, Number(q.treatment))
  const minutes = toMinutes(f('time'))
  const d = { name: f('name'), phone: f('phone'), email: normalizeEmail(f('email')) }
  if (!t || !validDate(q.date) || minutes === null || !validName(d.name) || !validPhone(d.phone) || (d.email && !validEmail(d.email))) {
    return newPage(c, q, 'חסרים פרטים או שאחד מהם לא תקין.', 400)
  }
  const client = await findOrCreateClient(c.env.DB, d)
  const { gapMin } = await getSettings(c.env.DB)
  const id = await book(c.env.DB, { clientId: client.id, treatment: t, startMs: toUtc(q.date, minutes), gapMin })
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
        <p>{a.treatment_name} · {price(a.price_ils)}<br />{formatHe(a.start_ms)} {STATUS[a.status]}</p>
        <div class="row">
          <a class="button" href={waLink(a.client_phone, `היי ${a.client_name}, לגבי התור שלך ב-${formatHe(a.start_ms)}: `)}>וואטסאפ</a>
          <a class="button ghost" href={`tel:${a.client_phone}`}>{a.client_phone}</a>
        </div>
        {a.status !== 'cancelled' && (
          <>
            <div class="row">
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
                <label>שעה<input type="time" name="time" value={toClock(minutes)} required /></label>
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
  const { gapMin } = await getSettings(c.env.DB)
  if (!(await move(c.env.DB, a.id, start, gapMin))) return detail(c, TAKEN, 409)
  await notify(c.env, 'moved', a.id, false)
  await onFreed(c.env, a.start_ms)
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
    await onFreed(c.env, a.start_ms)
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
