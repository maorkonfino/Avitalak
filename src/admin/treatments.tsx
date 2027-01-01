import { Hono, type Context } from 'hono'
import {
  addCategory, comingByTreatment, COURSES, removeTreatment, deleteCategory, getTreatment, listCategories, listTreatments, moveCategory, renameCategory, saveTreatment,
  type Category, type Treatment,
} from '../db/treatments'
import { addAddress, deleteAddress, listAddresses, renameAddress, type Address } from '../db/addresses'
import type { App } from '../env'
import { duration, priceOf } from '../lib/text'
import { readForm, validName } from '../pages/forms'
import { AdminLayout } from './layout'

export const treatmentAdmin = new Hono<App>()

const WEEKDAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש']

function Editor({ t, categories, addresses, others }: { t?: Treatment; categories: Category[]; addresses: Address[]; others: Treatment[] }) {
  const days = t?.days?.split(',') ?? []
  return (
    <form method="post" action="/admin/treatments" class="panel">
      {!!t?.id && <input type="hidden" name="id" value={String(t.id)} />}
      <label>שם<input name="name" value={t?.name ?? ''} required maxlength={80} /></label>
      <label>קטגוריה
        <select name="category">
          {categories.map((k) => <option value={k.key} selected={t?.category === k.key}>{k.name}</option>)}
        </select>
      </label>
      <label>כתובת
        <select name="address">
          {addresses.map((x) => <option value={String(x.id)} selected={t?.address_id === x.id}>{x.text}</option>)}
        </select>
      </label>
      <div class="fields">
        <label>משך בדקות<input type="number" name="duration" min={5} value={String(t?.duration_min ?? 30)} required /></label>
        <label>הפסקה אחרי (דקות)<input type="number" name="buffer" min={0} max={240} value={String(t?.buffer_min ?? 30)} required /></label>
      </div>
      {/* Their own row, so the two ends of a range stay side by side. */}
      <div class="fields">
        <label>מחיר בש"ח<input type="number" name="price" min={0} max={100000} value={String(t?.price_ils ?? '')} required /></label>
        <label>עד מחיר (לטווח)<input type="number" name="priceMax" min={1} max={100000} value={String(t?.price_max_ils ?? '')} /></label>
      </div>
      <div class="fields">
        <label>מרווח בין שעות (דקות)<input type="number" name="step" min={5} max={240} value={String(t?.slot_step ?? '')} placeholder="כללי" /></label>
        <label>סדר הצגה<input type="number" name="sort" value={String(t?.sort ?? 999)} required /></label>
      </div>
      <label>תיאור (לא חובה)<textarea name="description" maxlength={3000}>{t?.description ?? ''}</textarea></label>
      <fieldset class="weekdays">
        <legend>ימים מסוימים בלבד (ריק = כל יום פתוח)</legend>
        {WEEKDAYS.map((d, i) => <label class="check"><input type="checkbox" name={`day${i}`} checked={days.includes(String(i))} />{d}</label>)}
      </fieldset>
      <label>אחרי הטיפול להזכיר לי לקבוע (לא חובה)
        <select name="followUp">
          <option value="">בלי תזכורת</option>
          {others.filter((x) => x.id !== t?.id).map((x) => <option value={String(x.id)} selected={t?.follow_up_id === x.id}>{x.name}</option>)}
        </select>
      </label>
      <label class="check"><input type="checkbox" name="permanentOnly" checked={t?.permanent_only === 1} />רק ללקוחות קבועות</label>
      <label class="check"><input type="checkbox" name="active" checked={t ? t.active === 1 : true} />מוצג באתר</label>
      <button>שמירה</button>
    </form>
  )
}

function Categories({ categories, used }: { categories: Category[]; used: Set<string> }) {
  return (
    <section class="panel">
      <h2>קטגוריה חדשה</h2>
      <form method="post" action="/admin/categories">
        <label>שם<input name="name" required maxlength={40} /></label>
        <button>הוספה</button>
      </form>
      <h2>הקטגוריות</h2>
      <p class="muted">בחצים קובעים את הסדר באתר. תמונה לקטגוריה מוסיפים ב<a href="/admin/photos">תמונות</a>. קטגוריה מופיעה באתר אחרי שיש בה טיפול. אפשר למחוק רק קטגוריה ריקה.</p>
      {categories.map((k, i) => (
        <div class="category">
          {k.key !== COURSES && (
            <form method="post" action={`/admin/categories/${k.key}/move`} class="order">
              <button class="ghost" name="to" value="up" aria-label={`להזיז את ${k.name} למעלה`} disabled={i === 0}>▲</button>
              <button class="ghost" name="to" value="down" aria-label={`להזיז את ${k.name} למטה`} disabled={categories[i + 1]?.key === COURSES || i === categories.length - 1}>▼</button>
            </form>
          )}
          <form method="post" action={`/admin/categories/${k.key}`} class="row">
            <input name="name" value={k.name} aria-label="שם הקטגוריה" required maxlength={40} />
            <button class="ghost">שמירה</button>
          </form>
          {!used.has(k.key) && k.key !== COURSES && (
            <form method="post" action={`/admin/categories/${k.key}/delete`}><button class="ghost">מחיקה</button></form>
          )}
        </div>
      ))}
    </section>
  )
}

/** The bin opens a popup of the browser's own, so a slip of the finger removes nothing and no script is needed. */
function Remove({ id, name, coming }: { id: number; name: string; coming: number }) {
  return (
    <>
      <button type="button" class="bin" popovertarget={`remove-${id}`} aria-label={`מחיקת ${name}`}>
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" />
        </svg>
      </button>
      <div id={`remove-${id}`} popover="auto" class="confirm">
        <p><strong>למחוק את {name}?</strong></p>
        {coming > 0 && <p>תורים עתידיים: {coming}. הם נשארים ביומן.</p>}
        <form method="post" action={`/admin/treatments/${id}/delete`} class="row">
          <button>מחיקה</button>
          <button type="button" class="ghost" popovertarget={`remove-${id}`} popovertargetaction="hide">ביטול</button>
        </form>
      </div>
    </>
  )
}

function Addresses({ addresses, used }: { addresses: Address[]; used: Set<number> }) {
  return (
    <section class="panel">
      <h2>כתובת חדשה</h2>
      <form method="post" action="/admin/addresses">
        <label>כתובת<input name="text" required maxlength={100} /></label>
        <button>הוספה</button>
      </form>
      <h2>הכתובות</h2>
      <p class="muted">את הכתובת בוחרים בכל טיפול. שינוי כאן חל על תורים חדשים. אפשר למחוק רק כתובת שאין בה טיפולים.</p>
      {addresses.map((x) => (
        <div class="category">
          <form method="post" action={`/admin/addresses/${x.id}`} class="row">
            <input name="text" value={x.text} aria-label="כתובת" required maxlength={100} />
            <button class="ghost">שמירה</button>
          </form>
          {!used.has(x.id) && addresses.length > 1 && (
            <form method="post" action={`/admin/addresses/${x.id}/delete`}><button class="ghost">מחיקה</button></form>
          )}
        </div>
      ))}
    </section>
  )
}

type View = { edit?: Treatment; adding?: boolean; categories?: boolean; addresses?: boolean; error?: string; status?: 400 }

async function page(c: Context<App>, opts: View = {}) {
  const all = await listTreatments(c.env.DB, { includeHidden: true })
  const categories = await listCategories(c.env.DB)
  const addresses = await listAddresses(c.env.DB)
  const coming = await comingByTreatment(c.env.DB, Date.now())
  return c.html(
    <AdminLayout title="טיפולים" user={c.get('user')} error={opts.error} notice={c.req.query('saved') ? 'נשמר.' : undefined}>
      {opts.addresses ? (
        <>
          <Addresses addresses={addresses} used={new Set(all.map((t) => t.address_id))} />
          <p class="center"><a href="/admin/treatments">חזרה לרשימה</a></p>
        </>
      ) : opts.categories ? (
        <>
          <Categories categories={categories} used={new Set(all.map((t) => t.category))} />
          <p class="center"><a href="/admin/treatments">חזרה לרשימה</a></p>
        </>
      ) : opts.edit || opts.adding ? (
        <>
          <Editor t={opts.edit} categories={categories} addresses={addresses} others={all} />
        </>
      ) : (
        <>
          <p class="row">
            <a class="button" href="/admin/treatments?new=1">+ טיפול חדש</a>
            <a class="button ghost" href="/admin/treatments?categories=1">קטגוריות</a>
            <a class="button ghost" href="/admin/treatments?addresses=1">כתובות</a>
          </p>
          {categories.map(({ key, name: label }) => (
            <>
              <h2>{label}</h2>
              <ul class="list">
                {all.filter((t) => t.category === key).map((t) => (
                  <li class={t.active ? 'treatment' : 'treatment muted'}>
                    <a href={`/admin/treatments?id=${t.id}`}>{t.name}</a> · {duration(t.duration_min)} · {priceOf(t)}
                    {!t.active && ' · מוסתר'}
                    {t.permanent_only === 1 && ' · לקבועות בלבד'}
                    <Remove id={t.id} name={t.name} coming={coming.get(t.id) ?? 0} />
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
  return page(c, { edit, adding: !!c.req.query('new'), categories: !!c.req.query('categories'), addresses: !!c.req.query('addresses') })
})

const integer = (v: string, min: number, max: number) => (/^\d+$/.test(v) && Number(v) >= min && Number(v) <= max ? Number(v) : null)

treatmentAdmin.post('/admin/treatments', async (c) => {
  const f = await readForm(c)
  const name = f('name')
  const category = f('category')
  const duration_min = integer(f('duration'), 5, Number.MAX_SAFE_INTEGER)
  const price_ils = integer(f('price'), 0, 100_000)
  /** Shows the form again as she filled it, on the same treatment, so a mistake costs only its correction. */
  const retry = (error: string) => {
    // What she typed, as typed: the inputs only print it back.
    const draft = {
      id: Number(f('id')) || undefined,
      name, category, address_id: Number(f('address')),
      duration_min: f('duration'), buffer_min: f('buffer'), price_ils: f('price'), price_max_ils: f('priceMax'),
      slot_step: f('step'), sort: f('sort'), description: f('description'),
      days: WEEKDAYS.map((_, i) => i).filter((i) => f(`day${i}`) === 'on').join(','),
      follow_up_id: Number(f('followUp')) || null,
      active: f('active') === 'on' ? 1 : 0,
      permanent_only: f('permanentOnly') === 'on' ? 1 : 0,
    } as unknown as Treatment
    return page(c, { edit: draft, error, status: 400 })
  }
  if (!validName(name) || !(await listCategories(c.env.DB)).some((k) => k.key === category) || duration_min === null || price_ils === null) {
    return retry('בדקי את השם, הקטגוריה, המשך (לפחות 5 דקות) והמחיר.')
  }
  const addresses = await listAddresses(c.env.DB)
  // A form without the field keeps the address the treatment has.
  const chosen = f('address') || String((await getTreatment(c.env.DB, Number(f('id'))))?.address_id ?? addresses[0]!.id)
  const address = addresses.find((x) => String(x.id) === chosen)
  if (!address) return retry('בחרי כתובת מהרשימה.')
  const days = WEEKDAYS.map((_, i) => i).filter((i) => f(`day${i}`) === 'on')
  // As with the address, a form without the field keeps what the treatment has.
  const sentFollowUp = typeof (await c.req.parseBody()).followUp === 'string'
  const follow_up_id = sentFollowUp ? Number(f('followUp')) || null : ((await getTreatment(c.env.DB, Number(f('id'))))?.follow_up_id ?? null)
  // Blank means a set price; a form without the field keeps what the treatment has.
  const sentMax = typeof (await c.req.parseBody()).priceMax === 'string'
  const price_max_ils = !sentMax
    ? ((await getTreatment(c.env.DB, Number(f('id'))))?.price_max_ils ?? null)
    : f('priceMax') ? integer(f('priceMax'), price_ils + 1, 100_000) : null
  if (sentMax && f('priceMax') && price_max_ils === null) {
    return retry('ב"עד מחיר" צריך סכום גבוה מהמחיר, או להשאיר ריק.')
  }
  // Kept, like the others, when the form does not send it.
  const sentBuffer = typeof (await c.req.parseBody()).buffer === 'string'
  const buffer_min = sentBuffer ? integer(f('buffer'), 0, 240) : ((await getTreatment(c.env.DB, Number(f('id'))))?.buffer_min ?? 30)
  if (buffer_min === null) return retry('ההפסקה אחרי הטיפול צריכה להיות בין 0 ל-240 דקות.')
  // Blank means the general setting.
  const sentStep = typeof (await c.req.parseBody()).step === 'string'
  const slot_step = !sentStep
    ? ((await getTreatment(c.env.DB, Number(f('id'))))?.slot_step ?? null)
    : f('step') ? integer(f('step'), 5, 240) : null
  if (sentStep && f('step') && slot_step === null) {
    return retry('המרווח בין שעות צריך להיות בין 5 ל-240 דקות, או להשאיר ריק.')
  }
  await saveTreatment(c.env.DB, {
    permanent_only: f('permanentOnly') === 'on' ? 1 : 0,
    slot_step,
    buffer_min,
    price_max_ils,
    follow_up_id,
    id: Number(f('id')) || undefined,
    name,
    category,
    duration_min,
    price_ils,
    description: f('description').slice(0, 3000),
    sort: integer(f('sort'), 0, 100_000) ?? 999,
    active: f('active') === 'on' ? 1 : 0,
    days: days.length && days.length < 7 ? days.join(',') : null,
    address_id: address.id,
  })
  return c.redirect('/admin/treatments?saved=1')
})

treatmentAdmin.post('/admin/treatments/:id/delete', async (c) => {
  await removeTreatment(c.env.DB, Number(c.req.param('id')))
  return c.redirect('/admin/treatments?saved=1')
})

const badName = (c: Context<App>) => page(c, { categories: true, error: 'צריך שם לקטגוריה, עד 40 תווים.', status: 400 })
const categoryName = async (c: Context<App>) => {
  const name = (await readForm(c))('name')
  return name && name.length <= 40 ? name : null
}

treatmentAdmin.post('/admin/categories', async (c) => {
  const name = await categoryName(c)
  if (!name) return badName(c)
  await addCategory(c.env.DB, name)
  return c.redirect('/admin/treatments?categories=1&saved=1')
})

treatmentAdmin.post('/admin/categories/:key', async (c) => {
  const name = await categoryName(c)
  if (!name) return badName(c)
  await renameCategory(c.env.DB, c.req.param('key'), name)
  return c.redirect('/admin/treatments?categories=1&saved=1')
})

treatmentAdmin.post('/admin/categories/:key/move', async (c) => {
  await moveCategory(c.env.DB, c.req.param('key'), (await readForm(c))('to') === 'up' ? 'up' : 'down')
  return c.redirect('/admin/treatments?categories=1')
})

treatmentAdmin.post('/admin/categories/:key/delete', async (c) => {
  if (!(await deleteCategory(c.env.DB, c.req.param('key')))) {
    return page(c, { categories: true, error: 'אפשר למחוק רק קטגוריה בלי טיפולים.', status: 400 })
  }
  return c.redirect('/admin/treatments?categories=1&saved=1')
})

const badAddress = (c: Context<App>, error: string) => page(c, { addresses: true, error, status: 400 })
const addressText = async (c: Context<App>) => {
  const text = (await readForm(c))('text')
  return text && text.length <= 100 ? text : null
}
const NO_TEXT = 'צריך כתובת, עד 100 תווים.'

treatmentAdmin.post('/admin/addresses', async (c) => {
  const text = await addressText(c)
  if (!text) return badAddress(c, NO_TEXT)
  await addAddress(c.env.DB, text)
  return c.redirect('/admin/treatments?addresses=1&saved=1')
})

treatmentAdmin.post('/admin/addresses/:id', async (c) => {
  const text = await addressText(c)
  if (!text) return badAddress(c, NO_TEXT)
  await renameAddress(c.env.DB, Number(c.req.param('id')), text)
  return c.redirect('/admin/treatments?addresses=1&saved=1')
})

treatmentAdmin.post('/admin/addresses/:id/delete', async (c) => {
  if (!(await deleteAddress(c.env.DB, Number(c.req.param('id'))))) return badAddress(c, 'אפשר למחוק רק כתובת שאין בה טיפולים.')
  return c.redirect('/admin/treatments?addresses=1&saved=1')
})
