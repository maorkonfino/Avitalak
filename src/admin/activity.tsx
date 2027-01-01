import { Hono } from 'hono'
import { ACTIONS, ACTIVITY_MS, type Action } from '../db/activity'
import type { App } from '../env'
import { formatHe, toLocal } from '../lib/time'
import { clock } from '../pages/parts'
import { AdminLayout } from './layout'

export const activityAdmin = new Hono<App>()

const PAGE = 100
const dayName = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', weekday: 'long', day: 'numeric', month: 'long' })

type Row = { client_id: number; name: string; kind: Action; at_ms: number; treatment_name: string | null; start_ms: number | null }

activityAdmin.get('/admin/activity', async (c) => {
  const since = Date.now() - ACTIVITY_MS
  const asked = c.req.query('kind') ?? ''
  const kind = Object.hasOwn(ACTIONS, asked) ? asked : ''
  const page = Math.max(1, Math.floor(Number(c.req.query('page'))) || 1)
  const totals = await c.env.DB.prepare('SELECT kind, count(*) AS n FROM activity WHERE at_ms >= ? GROUP BY kind')
    .bind(since)
    .all<{ kind: string; n: number }>()
  const count = new Map(totals.results.map((r) => [r.kind, r.n]))
  const { results } = await c.env.DB.prepare(
    `SELECT a.*, c.name FROM activity a JOIN clients c ON c.id = a.client_id
     WHERE a.at_ms >= ?1 AND (?2 = '' OR a.kind = ?2) ORDER BY a.at_ms DESC, a.id DESC LIMIT ?3 OFFSET ?4`,
  )
    .bind(since, kind, PAGE + 1, (page - 1) * PAGE)
    .all<Row>()

  const days = new Map<string, Row[]>()
  for (const row of results.slice(0, PAGE)) {
    const { date } = toLocal(row.at_ms)
    days.set(date, [...(days.get(date) ?? []), row])
  }
  const link = (k: string, p = 1) => `/admin/activity?kind=${k}&page=${p}`

  return c.html(
    <AdminLayout title="פעולות" user={c.get('user')} bare>
      <h1>סיכום פעולות לקוחות</h1>
      <p class="muted center">בחודשיים האחרונים</p>
      <nav class="chips" aria-label="סינון">
        <a class="chip" href={link('')} aria-current={kind === '' ? 'page' : undefined}>הכל</a>
        {Object.entries(ACTIONS).map(([key, label]) => (
          <a class="chip" href={link(key)} aria-current={kind === key ? 'page' : undefined}>{label} · {count.get(key) ?? 0}</a>
        ))}
      </nav>
      {results.length === 0 && <p class="center">אין עדיין פעולות.</p>}
      {[...days].map(([date, rows]) => (
        <>
          <h2>{dayName.format(new Date(`${date}T00:00:00Z`))}</h2>
          <ul class="list activity">
            {rows.map((r) => (
              <li>
                <div class="line"><a href={`/admin/clients/${r.client_id}`}>{r.name}</a><span>{clock(r.at_ms)}</span></div>
                <p>{ACTIONS[r.kind]}{r.start_ms && ` · ${r.treatment_name} · ${formatHe(r.start_ms)}`}</p>
              </li>
            ))}
          </ul>
        </>
      ))}
      <p class="row">
        {page > 1 && <a class="button ghost" href={link(kind, page - 1)}>לחדשות יותר</a>}
        {results.length > PAGE && <a class="button ghost" href={link(kind, page + 1)}>לישנות יותר</a>}
      </p>
    </AdminLayout>,
  )
})
