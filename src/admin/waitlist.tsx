import { Hono, type Context } from 'hono'
import { takenInCalendar } from '../calendar/google'
import { book } from '../db/appointments'
import { matchTimes } from '../db/open'
import { getSettings } from '../db/schedule'
import type { Treatment } from '../db/treatments'
import type { App } from '../env'
import { waLink } from '../lib/text'
import { formatHe, toLocal } from '../lib/time'
import { PARTS, type Part } from '../lib/waitlist'
import { notify, sendSoon } from '../mail/jobs'
import { readForm } from '../pages/forms'
import { clock } from '../pages/parts'
import { AdminLayout, shortDate } from './layout'

export const waitlistAdmin = new Hono<App>()

type Entry = Treatment & {
  entry: number
  client_id: number
  date: string
  date_to: string
  part: Part
  client_name: string
  phone: string
}

/** Current entries with their treatment; `treatment.id` and `name` are the treatment's. */
async function load(db: D1Database, id = 0): Promise<Entry[]> {
  const { results } = await db
    .prepare(
      // The later duration_min wins: a first visit needs longer than the treatment says.
      `SELECT t.*, t.duration_min + w.first_visit * coalesce((SELECT first_visit_min FROM categories WHERE key = t.category), 0) AS duration_min,
         w.id AS entry, w.client_id, w.date, coalesce(w.date_to, w.date) AS date_to, w.part,
         c.name AS client_name, c.phone FROM waitlist w
       JOIN clients c ON c.id = w.client_id JOIN treatments t ON t.id = w.treatment_id
       WHERE coalesce(w.date_to, w.date) >= ?1 AND (?2 = 0 OR w.id = ?2) ORDER BY w.created_at, w.id LIMIT 40`,
    )
    .bind(toLocal(Date.now()).date, id)
    .all<Entry>()
  return results
}

const wants = (e: Entry) => ({ treatment: e, from: e.date, to: e.date_to, part: e.part })

async function page(c: Context<App>, error?: string, status: 200 | 409 = 200) {
  const list = await load(c.env.DB)
  const times = await matchTimes(c.env.DB, list.map(wants), Date.now(), 3)
  return c.html(
    <AdminLayout title="המתנה" user={c.get('user')} error={error} notice={c.req.query('booked') ? 'התור נקבע.' : undefined}>
      {list.length === 0 && <p>אין ממתינות.</p>}
      <ul class="list">
        {list.map((w, i) => (
          <li>
            <p>
              <strong>{w.client_name}</strong> · {w.name}
              <br />
              {shortDate(w.date)}{w.date_to !== w.date && ` עד ${shortDate(w.date_to)}`} · {PARTS[w.part].label}
            </p>
            {times[i]!.length === 0 ? (
              <p class="muted">אין כרגע שעה פנויה שמתאימה.</p>
            ) : (
              <div class="times">
                {times[i]!.map((ms) => (
                  <form method="post" action={`/admin/waitlist/${w.entry}/book`}>
                    <input type="hidden" name="start" value={String(ms)} />
                    <button class="ghost"><small>{shortDate(toLocal(ms).date).slice(0, 5)}</small>{clock(ms)}</button>
                  </form>
                ))}
              </div>
            )}
            <div class="row">
              <a href={waLink(w.phone, `היי ${w.client_name}, התפנה מקום ל${w.name}${times[i]!.length ? `: ${formatHe(times[i]![0]!)}` : ''}. מתאים לך?`)}>וואטסאפ</a>
              <form method="post" action={`/admin/waitlist/${w.entry}/remove`}><button class="ghost">הסרה</button></form>
            </div>
          </li>
        ))}
      </ul>
    </AdminLayout>,
    status,
  )
}

waitlistAdmin.get('/admin/waitlist', (c) => page(c))

const GONE = 'השעה הזו כבר לא פנויה.'

waitlistAdmin.post('/admin/waitlist/:id/book', async (c) => {
  const id = Number(c.req.param('id'))
  const [entry] = id > 0 ? await load(c.env.DB, id) : []
  if (!entry) return c.notFound()
  const start = Number((await readForm(c))('start'))
  const [open] = await matchTimes(c.env.DB, [wants(entry)], Date.now(), Infinity)
  const { gapMin } = await getSettings(c.env.DB)
  if (!open!.includes(start) || (await takenInCalendar(c.env, start, start + entry.duration_min * 60_000, gapMin))) {
    return page(c, GONE, 409)
  }
  const appointment = await book(c.env.DB, { clientId: entry.client_id, treatment: entry, startMs: start, gapMin })
  if (!appointment) return page(c, GONE, 409)
  await c.env.DB.prepare('DELETE FROM waitlist WHERE id = ?').bind(id).run()
  await notify(c.env, 'booked', appointment, false)
  sendSoon(c)
  return c.redirect('/admin/waitlist?booked=1')
})

waitlistAdmin.post('/admin/waitlist/:id/remove', async (c) => {
  await c.env.DB.prepare('DELETE FROM waitlist WHERE id = ?').bind(Number(c.req.param('id'))).run()
  return c.redirect('/admin/waitlist')
})
