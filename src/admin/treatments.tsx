import { Hono, type Context } from 'hono'
import { CATEGORIES, getTreatment, listTreatments, saveTreatment, type Category, type Treatment } from '../db/treatments'
import type { App } from '../env'
import { duration, price } from '../lib/text'
import { readForm, validName } from '../pages/forms'
import { AdminLayout } from './layout'

export const treatmentAdmin = new Hono<App>()

const WEEKDAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש']

function Editor({ t }: { t?: Treatment }) {
  const days = t?.days?.split(',') ?? []
  return (
    <form method="post" action="/admin/treatments" class="panel">
      {t && <input type="hidden" name="id" value={String(t.id)} />}
      <label>שם<input name="name" value={t?.name ?? ''} required maxlength={80} /></label>
      <label>קטגוריה
        <select name="category">
          {Object.entries(CATEGORIES).map(([key, label]) => <option value={key} selected={t?.category === key}>{label}</option>)}
        </select>
      </label>
      <div class="fields">
        <label>משך בדקות<input type="number" name="duration" min={5} max={600} value={String(t?.duration_min ?? 30)} required /></label>
        <label>מחיר בש"ח<input type="number" name="price" min={0} max={100000} value={String(t?.price_ils ?? '')} required /></label>
        <label>סדר הצגה<input type="number" name="sort" value={String(t?.sort ?? 999)} required /></label>
      </div>
      <label>להזכיר לחזור אחרי כמה שבועות (ריק = לא להזכיר)
        <input type="number" name="returnWeeks" min={1} max={104} value={String(t?.return_weeks ?? '')} />
      </label>
      <label>תיאור (לא חובה)<textarea name="description" maxlength={3000}>{t?.description ?? ''}</textarea></label>
      <fieldset class="weekdays">
        <legend>ימים מסוימים בלבד (ריק = כל יום פתוח)</legend>
        {WEEKDAYS.map((d, i) => <label class="check"><input type="checkbox" name={`day${i}`} checked={days.includes(String(i))} />{d}</label>)}
      </fieldset>
      <label class="check"><input type="checkbox" name="active" checked={t ? t.active === 1 : true} />מוצג באתר</label>
      <button>שמירה</button>
    </form>
  )
}

async function page(c: Context<App>, opts: { edit?: Treatment; adding?: boolean; error?: string; status?: 400 } = {}) {
  const all = await listTreatments(c.env.DB, { includeHidden: true })
  return c.html(
    <AdminLayout title="טיפולים" user={c.get('user')} error={opts.error} notice={c.req.query('saved') ? 'נשמר.' : undefined}>
      {opts.edit || opts.adding ? (
        <>
          <Editor t={opts.edit} />
          <p class="center"><a href="/admin/treatments">חזרה לרשימה</a></p>
        </>
      ) : (
        <>
          <p><a class="button" href="/admin/treatments?new=1">+ טיפול חדש</a></p>
          {Object.entries(CATEGORIES).map(([key, label]) => (
            <>
              <h2>{label}</h2>
              <ul class="list">
                {all.filter((t) => t.category === key).map((t) => (
                  <li class={t.active ? '' : 'muted'}>
                    <a href={`/admin/treatments?id=${t.id}`}>{t.name}</a> · {duration(t.duration_min)} · {price(t.price_ils)}
                    {!t.active && ' · מוסתר'}
                  </li>
                ))}
              </ul>
            </>
          ))}
        </>
      )}
    </AdminLayout>,
    opts.status ?? 200,
  )
}

treatmentAdmin.get('/admin/treatments', async (c) => {
  const id = Number(c.req.query('id'))
  const edit = id ? ((await getTreatment(c.env.DB, id)) ?? undefined) : undefined
  return page(c, { edit, adding: !!c.req.query('new') })
})

const integer = (v: string, min: number, max: number) => (/^\d+$/.test(v) && Number(v) >= min && Number(v) <= max ? Number(v) : null)

treatmentAdmin.post('/admin/treatments', async (c) => {
  const f = await readForm(c)
  const name = f('name')
  const category = f('category')
  const duration_min = integer(f('duration'), 5, 600)
  const price_ils = integer(f('price'), 0, 100_000)
  if (!validName(name) || !(category in CATEGORIES) || duration_min === null || price_ils === null) {
    return page(c, { adding: true, error: 'בדקי את השם, הקטגוריה, המשך (5 עד 600 דקות) והמחיר.', status: 400 })
  }
  const days = WEEKDAYS.map((_, i) => i).filter((i) => f(`day${i}`) === 'on')
  await saveTreatment(c.env.DB, {
    id: Number(f('id')) || undefined,
    name,
    category: category as Category,
    duration_min,
    price_ils,
    description: f('description').slice(0, 3000),
    sort: integer(f('sort'), 0, 100_000) ?? 999,
    active: f('active') === 'on' ? 1 : 0,
    days: days.length && days.length < 7 ? days.join(',') : null,
    return_weeks: integer(f('returnWeeks'), 1, 104),
  })
  return c.redirect('/admin/treatments?saved=1')
})
