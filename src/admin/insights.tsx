import { Hono } from 'hono'
import type { App } from '../env'
import { price, waLink } from '../lib/text'
import { addDays, toLocal, toUtc } from '../lib/time'
import { AdminLayout, shortDate } from './layout'

export const insights = new Hono<App>()

const WEEK = 7 * 86_400_000

insights.get('/admin/returning', async (c) => {
  const now = Date.now()
  // The newest visit per client and category, upcoming ones included, so a booked client is never "due".
  // SQLite takes the other columns from the row that holds max().
  const { results } = await c.env.DB.prepare(
    `WITH latest AS (
       SELECT a.client_id, a.treatment_name, t.return_weeks, max(a.start_ms) AS start_ms
       FROM appointments a JOIN treatments t ON t.id = a.treatment_id
       WHERE a.status IN ('booked', 'done')
       GROUP BY a.client_id, t.category
     )
     SELECT c.id, c.name, c.phone, l.treatment_name, l.start_ms FROM latest l JOIN clients c ON c.id = l.client_id
     WHERE l.return_weeks IS NOT NULL AND l.start_ms + l.return_weeks * ?2 <= ?1
     ORDER BY l.start_ms DESC LIMIT 100`,
  )
    .bind(now, WEEK)
    .all<{ id: number; name: string; phone: string; treatment_name: string; start_ms: number }>()
  return c.html(
    <AdminLayout title="לחזרה" user={c.get('user')}>
      <p class="muted">לקוחות שהגיע הזמן שלהן לחזור ואין להן תור. הזמן לכל טיפול נקבע במסך "טיפולים".</p>
      {results.length === 0 && <p>אין כרגע.</p>}
      <ul class="list">
        {results.map((r) => (
          <li class="row">
            <span>
              <a href={`/admin/clients/${r.id}`}>{r.name}</a> · {r.treatment_name} · {shortDate(toLocal(r.start_ms).date)} (לפני{' '}
              {Math.floor((now - r.start_ms) / WEEK)} שבועות)
            </span>
            {r.phone && (
              <a
                class="button ghost"
                href={waLink(r.phone, `היי ${r.name}, עבר קצת זמן מאז ה${r.treatment_name}. רוצה לקבוע תור? ${c.env.SITE_URL}`)}
              >
                וואטסאפ
              </a>
            )}
          </li>
        ))}
      </ul>
    </AdminLayout>,
  )
})

const monthName = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', month: 'long', year: 'numeric' })
const label = (month: string) => monthName.format(new Date(`${month}-01T00:00:00Z`))
const nextMonth = (month: string) => addDays(`${month}-01`, 32).slice(0, 7)

/** Marked done, or its time passed with nothing said against it (the same rule as `isVisit`). */
const VISIT = `(a.status = 'done' OR (a.status = 'booked' AND a.end_ms <= ?2))`

insights.get('/admin/summary', async (c) => {
  const now = Date.now()
  const current = toLocal(now).date.slice(0, 7)
  const months = [current]
  while (months.length < 12) months.push(addDays(`${months.at(-1)}-01`, -1).slice(0, 7))
  const asked = c.req.query('month') ?? ''
  const month = months.includes(asked) ? asked : current
  const ranges = months.map((m) => ({ month: m, from: toUtc(`${m}-01`, 0), to: toUtc(`${nextMonth(m)}-01`, 0) }))

  const { results } = await c.env.DB.prepare(
    `SELECT m.value ->> 'month' AS month,
       count(*) FILTER (WHERE ${VISIT}) AS visits,
       coalesce(sum(a.price_ils) FILTER (WHERE ${VISIT}), 0) AS income,
       count(*) FILTER (WHERE a.status = 'no_show') AS missed,
       count(*) FILTER (WHERE a.status = 'cancelled') AS cancelled
     FROM json_each(?1) m
     LEFT JOIN appointments a ON a.start_ms >= m.value ->> 'from' AND a.start_ms < m.value ->> 'to'
     GROUP BY 1 ORDER BY 1 DESC`,
  )
    .bind(JSON.stringify(ranges), now)
    .all<{ month: string; visits: number; income: number; missed: number; cancelled: number }>()
  const chosen = results.find((r) => r.month === month)!
  const range = ranges.find((r) => r.month === month)!
  const top = await c.env.DB.prepare(
    `SELECT a.treatment_name AS name, count(*) AS visits, sum(a.price_ils) AS income FROM appointments a
     WHERE a.start_ms >= ?1 AND a.start_ms < ?3 AND ${VISIT}
     GROUP BY 1 ORDER BY income DESC, visits DESC LIMIT 10`,
  )
    .bind(range.from, now, range.to)
    .all<{ name: string; visits: number; income: number }>()
  const most = Math.max(1, ...results.map((r) => r.income))

  return c.html(
    <AdminLayout title="סיכום" user={c.get('user')}>
      <h2 class="center">{label(month)}</h2>
      <p class="total">{price(chosen.income)}</p>
      <p class="center">
        {chosen.visits} טיפולים · {chosen.missed} לא הגיעו · {chosen.cancelled} ביטולים
      </p>
      {top.results.length > 0 && (
        <>
          <h3>הטיפולים המובילים</h3>
          <ul class="history">
            {top.results.map((t) => <li class="line"><span>{t.name} · {t.visits}</span><span>{price(t.income)}</span></li>)}
          </ul>
        </>
      )}
      <h3>לפי חודשים</h3>
      <ul class="history">
        {results.map((r) => (
          <li>
            <a class="line" href={`/admin/summary?month=${r.month}`}><span>{label(r.month)}</span><span>{price(r.income)}</span></a>
            <div class="bar" style={`width:${Math.round((r.income / most) * 100)}%`} />
          </li>
        ))}
      </ul>
      <p class="muted">לפי המחירון של כל טיפול ביום הקביעה. הנחות ותשלומים בפועל לא נרשמים.</p>
    </AdminLayout>,
  )
})
