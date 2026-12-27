import { Hono, type Context } from 'hono'
import { between, book, getAppointment, move, reopen, setStatus } from '../db/appointments'
import { blocksBetween, getBlock } from '../db/blocks'
import { createClient, getClientByEmail, normalizeEmail, type Client } from '../db/clients'
import { openSlots } from '../db/open'
import { getHours, getSettings } from '../db/schedule'
import { getTreatment, listTreatments } from '../db/treatments'
import type { App } from '../env'
import { price, waLink } from '../lib/text'
import { addDays, formatHe, toLocal, toUtc } from '../lib/time'
import { gmailConnection } from '../mail/gmail'
import { notify, onFreed, sendSoon } from '../mail/jobs'
import { readForm, validDate, validEmail, validName, validPhone } from '../pages/forms'
import { clock } from '../pages/parts'
import { Grid } from './grid'
import { AdminLayout, NoteForm, shortDate, toClock, toMinutes } from './layout'

export const calendar = new Hono<App>()

const TAKEN = 'הזמן הזה חופף לתור אחר.'
const STATUS = { booked: '', cancelled: 'בוטל', done: 'בוצע', no_show: 'לא הגיעה' }
const weekdayName = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'numeric' })
const dayName = (date: string) => weekdayName.format(new Date(`${date}T00:00:00Z`))

calendar.get('/admin', async (c) => {
  const today = toLocal(Date.now()).date
  const asked = c.req.query('date') ?? ''
  const date = validDate(asked) ? asked : today
  const week = c.req.query('view') === 'week'
  const first = week ? addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay()) : date
  const days = Array.from({ length: week ? 7 : 1 }, (_, i) => addDays(first, i))
  const from = toUtc(first, 0)
  const to = toUtc(addDays(first, days.length), 0)
  const appointments = await between(c.env.DB, from, to)
  const blocks = await blocksBetween(c.env.DB, from, to)
  const google = await c.env.DB.prepare('SELECT start_ms, end_ms FROM calendar_busy WHERE start_ms < ?2 AND end_ms > ?1')
    .bind(from, to)
    .all<{ start_ms: number; end_ms: number }>()
  const { weekly, overrides } = await getHours(c.env.DB, first, days.at(-1)!)
  const cancelled = appointments.filter((a) => a.status === 'cancelled')
  const gmail = await gmailConnection(c.env.DB)
  const link = (d: string, view = week ? 'week' : 'day') => `/admin?date=${d}&view=${view}`
  return c.html(
    <AdminLayout title="יומן" user={c.get('user')}>
      {!!gmail?.broken && (
        <p class="error" role="alert">האתר לא מצליח לשלוח דוא"ל. <a href="/connect-gmail">לאשר מחדש את Gmail</a></p>
      )}
      <div class="row">
        <a class="button ghost" href={link(addDays(date, week ? -7 : -1))}>הקודם</a>
        <a class="button ghost" href={link(today)}>היום</a>
        <a class="button ghost" href={link(addDays(date, week ? 7 : 1))}>הבא</a>
        <a class="button ghost" href={link(date, week ? 'day' : 'week')}>{week ? 'תצוגת יום' : 'תצוגת שבוע'}</a>
        <a class="button" href={`/admin/appointments/new?date=${date}`}>+ תור חדש</a>
        <a class="button ghost" href={`/admin/add?date=${date}`}>+ חסימת זמן</a>
        <form method="get" action="/admin" class="row">
          <input type="date" name="date" value={date} aria-label="מעבר לתאריך" />
          <button class="ghost">מעבר</button>
        </form>
      </div>
      <p class="muted">לחיצה על שעה פנויה ביומן מוסיפה תור או חסימה.</p>
      <Grid
        days={days.map((d) => ({ date: d, label: dayName(d), href: week ? link(d, 'day') : undefined }))}
        appointments={appointments}
        blocks={blocks}
        google={google.results}
        weekly={weekly}
        overrides={overrides}
      />
      {cancelled.length > 0 && (
        <details>
          <summary>תורים שבוטלו ({cancelled.length})</summary>
          <ul>{cancelled.map((a) => <li><a href={`/admin/appointments/${a.id}`}>{formatHe(a.start_ms)} · {a.client_name} · {a.treatment_name}</a></li>)}</ul>
        </details>
      )}
    </AdminLayout>,
  )
})

type BlockInput = { date: string; from: string; to: string; note: string }

function addPage(c: Context<App>, q: BlockInput, error?: string, status: 200 | 400 = 200) {
  const time = q.from ? `&time=${encodeURIComponent(q.from)}` : ''
  return c.html(
    <AdminLayout title="יומן" user={c.get('user')} error={error}>
      <section class="panel">
        <p><a class="button" href={`/admin/appointments/new?date=${q.date}${time}`}>+ תור ללקוחה</a></p>
        <h2>חסימת זמן</h2>
        <form method="post" action="/admin/blocks">
          <label>תאריך<input type="date" name="date" value={q.date} required /></label>
          <div class="fields">
            <label>משעה<input type="time" name="from" value={q.from} /></label>
            <label>עד שעה<input type="time" name="to" value={q.to} /></label>
          </div>
          <label class="check"><input type="checkbox" name="allDay" />כל היום</label>
          <label>על מה (לא חובה, רק את רואה)<input name="note" value={q.note} maxlength={80} /></label>
          <button>חסימה</button>
        </form>
        <p><a href={`/admin?date=${q.date}`}>חזרה ליומן</a></p>
      </section>
    </AdminLayout>,
    status,
  )
}

calendar.get('/admin/add', (c) => {
  const asked = c.req.query('date') ?? ''
  const minutes = toMinutes(c.req.query('time') ?? '')
  return addPage(c, {
    date: validDate(asked) ? asked : toLocal(Date.now()).date,
    from: minutes === null ? '' : toClock(minutes),
    to: minutes === null ? '' : toClock(Math.min(minutes + 60, 1439)),
    note: '',
  })
})

calendar.post('/admin/blocks', async (c) => {
  const f = await readForm(c)
  const q = { date: f('date'), from: f('from'), to: f('to'), note: f('note').slice(0, 80) }
  const allDay = f('allDay') === 'on'
  const from = allDay ? 0 : toMinutes(q.from)
  const to = allDay ? 1440 : toMinutes(q.to)
  if (!validDate(q.date) || from === null || to === null || to <= from) return addPage(c, q, 'בחרי שעת התחלה ושעת סיום מאוחרת ממנה.', 400)
  await c.env.DB.prepare('INSERT INTO blocks (start_ms, end_ms, note) VALUES (?, ?, ?)')
    .bind(toUtc(q.date, from), toUtc(q.date, to), q.note)
    .run()
  return c.redirect(`/admin?date=${q.date}`)
})

calendar.get('/admin/blocks/:id', async (c) => {
  const b = await getBlock(c.env.DB, Number(c.req.param('id')))
  if (!b) return c.notFound()
  return c.html(
    <AdminLayout title="יומן" user={c.get('user')}>
      <section class="panel">
        <h2>{b.note || 'זמן חסום'}</h2>
        <p>{formatHe(b.start_ms)} עד {formatHe(b.end_ms)}</p>
        <form method="post" action={`/admin/blocks/${b.id}/delete`}><button class="danger">ביטול החסימה</button></form>
        <p><a href={`/admin?date=${toLocal(b.start_ms).date}`}>חזרה ליומן</a></p>
      </section>
    </AdminLayout>,
  )
})

calendar.post('/admin/blocks/:id/delete', async (c) => {
  const b = await getBlock(c.env.DB, Number(c.req.param('id')))
  if (!b) return c.notFound()
  await c.env.DB.prepare('DELETE FROM blocks WHERE id = ?').bind(b.id).run()
  await onFreed(c.env, b.start_ms)
  sendSoon(c)
  return c.redirect(`/admin?date=${toLocal(b.start_ms).date}`)
})

async function newPage(c: Context<App>, q: { treatment?: string; date?: string; time?: string }, error?: string, status: 200 | 400 | 409 = 200) {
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
        {q.time && <input type="hidden" name="time" value={q.time} />}
        <button class="ghost">הצגת שעות</button>
      </form>
      {t && (
        <form method="post" action="/admin/appointments" class="panel">
          <input type="hidden" name="treatment" value={String(t.id)} />
          <input type="hidden" name="date" value={date} />
          <label>שעה
            <input type="time" name="time" list="free" value={q.time ?? ''} required />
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
  const q = { treatment: f('treatment'), date: f('date'), time: f('time') }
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
