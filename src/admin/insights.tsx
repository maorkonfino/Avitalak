import { Hono } from 'hono'
import type { App } from '../env'
import { price } from '../lib/text'
import { addDays, toLocal, toUtc } from '../lib/time'
import { AdminLayout } from './layout'

export const insights = new Hono<App>()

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
