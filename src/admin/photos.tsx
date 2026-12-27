import { Hono, type Context } from 'hono'
import { isSlot, PHOTO_SLOTS, photos, type Slot } from '../db/photos'
import { COURSES, listCategories } from '../db/treatments'
import type { App } from '../env'
import { AdminLayout } from './layout'

export const photoAdmin = new Hono<App>()

/** The shape the site shows each picture in; squares unless said otherwise. */
const RATIOS: Record<string, string> = { hero: '4/3', portrait: '344/442' }

/** The pictures of the page itself, then one for each category tab, in the site's order. */
async function places(db: D1Database) {
  const categories = (await listCategories(db)).filter((k) => k.key !== COURSES)
  const fixed = (Object.keys(PHOTO_SLOTS) as Slot[]).filter((slot) => !categories.some((k) => k.key === slot))
  return [
    ...fixed.map((slot) => ({ slot: slot as string, label: PHOTO_SLOTS[slot].label as string, category: false })),
    ...categories.map((k) => ({ slot: k.key, label: `קטגוריה: ${k.name}`, category: true })),
  ]
}

/** The page shrinks photos well below this before sending; it keeps serving them within the Worker's CPU time. */
const MAX_BYTES = 400_000

async function page(c: Context<App>, error?: string, status: 200 | 400 = 200) {
  const current = await photos(c.env.DB)
  const list = await places(c.env.DB)
  return c.html(
    <AdminLayout title="תמונות" user={c.get('user')} error={error} notice={c.req.query('saved') ? 'נשמר.' : undefined}>
      <p class="muted">בוחרים תמונה והיא עולה מיד לאתר.</p>
      <div class="grid">
        {list.map(({ slot, label, category }) => (
          <section class="card photo-card">
            <h3>{label}</h3>
            {current.src(slot) ? <img class="thumb" src={current.src(slot)} alt="" loading="lazy" /> : <div class="thumb empty">אין תמונה</div>}
            <form method="post" action={`/admin/photos/${slot}`} enctype="multipart/form-data">
              <label class="button ghost pick">{current.src(slot) ? 'החלפת תמונה' : 'הוספת תמונה'}<input type="file" name="photo" accept="image/*" required class="sr" data-ratio={RATIOS[slot] ?? '1/1'} /></label>
              <noscript><button>העלאה</button></noscript>
            </form>
            {/* A category can do without a picture; the page itself would be left with a hole. */}
            {(category ? current.src(slot) : current.isOwn(slot)) && (
              <form method="post" action={`/admin/photos/${slot}/remove`}><button class="ghost">{category ? 'הסרת התמונה' : 'חזרה לתמונה הקודמת'}</button></form>
            )}
            {current.removed(slot) && (
              <form method="post" action={`/admin/photos/${slot}/restore`}><button class="ghost">שחזור תמונה</button></form>
            )}
          </section>
        ))}
      </div>
      <script src="/upload.js" defer />
    </AdminLayout>,
    status,
  )
}

photoAdmin.get('/admin/photos', (c) => page(c))

/** By its first bytes, never by what the browser says it is. */
function imageType(b: Uint8Array): string | null {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg'
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png'
  const text = String.fromCharCode(...b.subarray(0, 12))
  return text.startsWith('RIFF') && text.endsWith('WEBP') ? 'image/webp' : null
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(binary)
}

photoAdmin.post('/admin/photos/:slot', async (c) => {
  const slot = c.req.param('slot')
  if (!(await places(c.env.DB)).some((p) => p.slot === slot)) return c.notFound()
  const { photo } = await c.req.parseBody()
  if (!(photo instanceof File) || photo.size > MAX_BYTES) return page(c, 'התמונה גדולה מדי. נסי שוב או בחרי תמונה אחרת.', 400)
  const bytes = new Uint8Array(await photo.arrayBuffer())
  const type = imageType(bytes)
  if (!type) return page(c, 'זה לא קובץ תמונה.', 400)
  await c.env.DB.prepare(
    `INSERT INTO photos (slot, type, data, updated_at) VALUES (?, ?, ?, ?)
     ON CONFLICT (slot) DO UPDATE SET type = excluded.type, data = excluded.data, updated_at = excluded.updated_at`,
  )
    .bind(slot, type, toBase64(bytes), Date.now())
    .run()
  return c.redirect('/admin/photos?saved=1')
})

photoAdmin.post('/admin/photos/:slot/remove', async (c) => {
  const slot = c.req.param('slot')
  const place = (await places(c.env.DB)).find((p) => p.slot === slot)
  if (!place) return c.notFound()
  // A category with a picture built into the site needs a mark, or that picture would come back.
  await (place.category && isSlot(slot)
    ? c.env.DB.prepare("INSERT OR REPLACE INTO photos (slot, type, data, updated_at) VALUES (?, '', '', ?)").bind(slot, Date.now())
    : c.env.DB.prepare('DELETE FROM photos WHERE slot = ?').bind(slot)
  ).run()
  return c.redirect('/admin/photos')
})

photoAdmin.post('/admin/photos/:slot/restore', async (c) => {
  await c.env.DB.prepare("DELETE FROM photos WHERE slot = ? AND type = ''").bind(c.req.param('slot')).run()
  return c.redirect('/admin/photos')
})
