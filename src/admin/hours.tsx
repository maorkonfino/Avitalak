import { Hono, type Context } from 'hono'
import { listAddresses } from '../db/addresses'
import { between } from '../db/appointments'
import { getHours, type Override } from '../db/schedule'
import { listTreatments } from '../db/treatments'
import type { App } from '../env'
import { formatHe, addDays, toLocal, toUtc } from '../lib/time'
import { readForm, validDate } from '../pages/forms'
import { AdminLayout, shortDate, TimeSelect, toClock, toMinutes } from './layout'

export const hoursAdmin = new Hono<App>()

const WEEKDAYS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שבת']
/** Not a rule of the business: it only stops a mistyped year from writing tens of thousands of days. */
const MAX_RANGE = 3 * 366
/** The street's name is enough to tell the clinics apart, and fits beside the hours. */
const short = (address: string) => address.split(/[\d,]/)[0]!.trim() || address

/** Days that follow each other with the same hours are one entry, as she added them. */
function ranges(days: Override[]) {
  const found: (Override & { from: string; to: string })[] = []
  for (const day of days) {
    const last = found.at(-1)
    if (last && day.date === addDays(last.to, 1) && day.closed === last.closed && day.start === last.start && day.end === last.end && day.address === last.address && String(day.treatments) === String(last.treatments)) last.to = day.date
    else found.push({ ...day, from: day.date, to: day.date })
  }
  return found
}

async function page(c: Context<App>, opts: { error?: string; status?: 400 } = {}) {
  const today = toLocal(Date.now()).date
  const { weekly, overrides } = await getHours(c.env.DB, today, '9999-12-31')
  const clinics = await listAddresses(c.env.DB)
  const treatments = await listTreatments(c.env.DB, { includeHidden: true })
  const offered = treatments.filter((t) => t.active)
  const only = (ids?: number[]) => (ids ? ` · רק: ${treatments.filter((t) => ids.includes(t.id)).map((t) => t.name).join(', ')}` : '')
  const from = c.req.query('from') ?? ''
  const to = c.req.query('to') ?? ''
  const caught = validDate(from) && validDate(to)
    ? (await between(c.env.DB, toUtc(from, 0), toUtc(addDays(to, 1), 0))).filter((a) => a.status === 'booked')
    : []
  return c.html(
    <AdminLayout title="שעות" user={c.get('user')} error={opts.error} notice={c.req.query('saved') ? 'נשמר.' : undefined}>
      {caught.length > 0 && (
        <section class="error">
          <p>יש תורים בימים שסגרת. הם לא בוטלו אוטומטית:</p>
          <ul>{caught.map((a) => <li><a href={`/admin/appointments/${a.id}`}>{formatHe(a.start_ms)} · {a.client_name}</a></li>)}</ul>
        </section>
      )}
      <h2>שעות קבועות</h2>
      <form method="post" action="/admin/hours/weekly" class="weekly">
        <ul class="list">
          {WEEKDAYS.map((day, i) => (
            <li class="day-hours">
              <strong>{day}</strong>
              {(['a', 'b'] as const).map((part, n) => {
                const at = weekly[i]?.[n]
                return (
                  <>
                    <TimeSelect name={`s${i}${part}`} value={at ? toClock(at.start) : ''} label={`${day}, משעה`} />
                    <span>עד</span>
                    <TimeSelect name={`e${i}${part}`} value={at ? toClock(at.end) : ''} label={`${day}, עד שעה`} />
                    <select name={`a${i}${part}`} aria-label={`${day}, כתובת`}>
                      {clinics.map((x) => <option value={String(x.id)} selected={at?.address === x.id}>{short(x.text)}</option>)}
                    </select>
                  </>
                )
              })}
            </li>
          ))}
        </ul>
        <p class="muted">כל טיפול נקבע רק בשעות של הכתובת שלו. יום בלי שעות הוא יום סגור. השורה השנייה היא לשעות אחרי הפסקה.</p>
        <button>שמירת השעות</button>
      </form>
      <h2>חופשה, יום עבודה נוסף או שעות מיוחדות</h2>
      <p class="muted">לפתוח יום שסגור בדרך כלל: בוחרים תאריך, "פתוח", כתובת ושעות. ביום רגיל, השעות האלה מחליפות את השעות הקבועות.</p>
      <form method="post" action="/admin/hours/override" class="card-form pairs">
        <label>מתאריך<input type="date" name="date" min={today} required /></label>
        <label>עד תאריך (לא חובה)<input type="date" name="to" min={today} /></label>
        <label>סוג
          <select name="kind">
            <option value="closed">סגור</option>
            <option value="open">פתוח (יום נוסף או שעות אחרות)</option>
          </select>
        </label>
        <label>כתובת (כשפתוח)
          <select name="address">{clinics.map((x) => <option value={String(x.id)}>{short(x.text)}</option>)}</select>
        </label>
        <label>משעה<TimeSelect name="start" /></label>
        <label>עד שעה<TimeSelect name="end" /></label>
        <div class="picks">
          <span>אילו טיפולים (כשפתוח)</span>
          <details data-picks>
            <summary>כל הטיפולים</summary>
            <div>
              <label class="check"><input type="checkbox" name="allTreatments" checked data-all />כל הטיפולים</label>
              {offered.map((t) => (
                <label class="check"><input type="checkbox" name={`t${t.id}`} />{t.name}{clinics.length > 1 && ` · ${short(clinics.find((x) => x.id === t.address_id)?.text ?? '')}`}</label>
              ))}
            </div>
          </details>
        </div>
        <button>הוספה</button>
      </form>
      <ul class="list closed-dates">
        {ranges(overrides).map((o) => (
          <li class="row">
            <span>{o.from === o.to ? shortDate(o.from) : `${shortDate(o.from)} – ${shortDate(o.to)}`}: {o.closed ? 'סגור' : `פתוח ${toClock(o.start!)}–${toClock(o.end!)} · ${short(clinics.find((x) => x.id === o.address)?.text ?? '')}${only(o.treatments)}`}</span>
            <form method="post" action="/admin/hours/override/remove">
              <input type="hidden" name="from" value={o.from} />
              <input type="hidden" name="to" value={o.to} />
              <button class="ghost">הסרה</button>
            </form>
          </li>
        ))}
      </ul>
    </AdminLayout>,
    opts.status ?? 200,
  )
}

hoursAdmin.get('/admin/hours', (c) => page(c))

hoursAdmin.post('/admin/hours/weekly', async (c) => {
  const f = await readForm(c)
  const clinics = await listAddresses(c.env.DB)
  const rows: { d: number; s: number; e: number; a: number }[] = []
  for (let d = 0; d < 7; d++) {
    // She can be in one place at a time, so the second row starts after the first ends, wherever each is.
    let previousEnd = -1
    for (const part of ['a', 'b']) {
      const [from, to] = [f(`s${d}${part}`), f(`e${d}${part}`)]
      if (!from && !to) continue
      const s = toMinutes(from)
      const e = toMinutes(to)
      const clinic = clinics.find((x) => String(x.id) === f(`a${d}${part}`)) ?? clinics[0]!
      if (s === null || e === null || e <= s || s < previousEnd) {
        return page(c, { error: `בדקי את השעות ביום ${WEEKDAYS[d]}. שום דבר לא נשמר.`, status: 400 })
      }
      previousEnd = e
      rows.push({ d, s, e, a: clinic.id })
    }
  }
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM weekly_hours'),
    c.env.DB.prepare(
      `INSERT INTO weekly_hours (weekday, start_min, end_min, address_id)
       SELECT value ->> 'd', value ->> 's', value ->> 'e', value ->> 'a' FROM json_each(?)`,
    ).bind(JSON.stringify(rows)),
  ])
  return c.redirect('/admin/hours?saved=1')
})

hoursAdmin.post('/admin/hours/override', async (c) => {
  const f = await readForm(c)
  const date = f('date')
  const to = f('to') || date
  const closed = f('kind') !== 'open'
  const start = toMinutes(f('start'))
  const end = toMinutes(f('end'))
  if (!validDate(date) || !validDate(to) || to < date || to > addDays(date, MAX_RANGE)) {
    return page(c, { error: 'בדקי את התאריכים (עד 3 שנים בכל פעם).', status: 400 })
  }
  if (!closed && (start === null || end === null || end <= start)) return page(c, { error: 'לשעות מיוחדות צריך שעת התחלה ושעת סיום.', status: 400 })
  const clinics = await listAddresses(c.env.DB)
  const clinic = clinics.find((x) => String(x.id) === f('address')) ?? clinics[0]!
  // Nothing ticked means all of them.
  const chosen = closed ? [] : (await listTreatments(c.env.DB)).filter((t) => f(`t${t.id}`) === 'on')
  const elsewhere = chosen.find((t) => t.address_id !== clinic.id)
  if (elsewhere) return page(c, { error: `${elsewhere.name} ניתן בכתובת אחרת מזו שבחרת. שום דבר לא נשמר.`, status: 400 })
  const dates: string[] = []
  for (let d = date; d <= to; d = addDays(d, 1)) dates.push(d)
  const json = JSON.stringify(dates)
  await c.env.DB.batch([
    // A new entry replaces whatever was set for those days.
    c.env.DB.prepare('DELETE FROM overrides WHERE date IN (SELECT value FROM json_each(?))').bind(json),
    c.env.DB.prepare('INSERT INTO overrides (date, closed, start_min, end_min, address_id, treatments) SELECT value, ?2, ?3, ?4, ?5, ?6 FROM json_each(?1)')
      .bind(json, closed ? 1 : 0, closed ? null : start, closed ? null : end, closed ? null : clinic.id, chosen.map((t) => t.id).join(',') || null),
  ])
  return c.redirect(closed ? `/admin/hours?saved=1&from=${date}&to=${to}` : '/admin/hours?saved=1')
})

hoursAdmin.post('/admin/hours/override/remove', async (c) => {
  const f = await readForm(c)
  await c.env.DB.prepare('DELETE FROM overrides WHERE date BETWEEN ? AND ?').bind(f('from'), f('to')).run()
  return c.redirect('/admin/hours')
})
