import { Hono } from 'hono'
import { photos, type Slot } from '../db/photos'
import { COURSES, listCategories, listTreatments, type Treatment } from '../db/treatments'
import type { App } from '../env'
import { CANCEL_POLICY, CONTACT, duration, price, waLink } from '../lib/text'
import { Layout } from './layout'

export const publicPages = new Hono<App>()

function Card({ t }: { t: Treatment }) {
  return (
    <article class={`card ${t.category}`}>
      <h3>{t.name}</h3>
      {t.description && (
        <details>
          <summary>פרטים</summary>
          <p class="pre">{t.description}</p>
        </details>
      )}
      <p class="meta">
        {duration(t.duration_min)}
        <br />
        {price(t.price_ils)}
      </p>
      <a class="button" href={`/book/${t.id}`} aria-label={`קביעת תור: ${t.name}`}>קבעי תור</a>
    </article>
  )
}

function Row({ t }: { t: Treatment }) {
  return (
    <li class={`item ${t.category}`}>
      <div>
        <h3>{t.name}</h3>
        <p>{duration(t.duration_min)} · {price(t.price_ils)}</p>
        {t.description && (
          <details>
            <summary>פרטים</summary>
            <p class="pre">{t.description}</p>
          </details>
        )}
      </div>
      <a class="button ghost" href={`/book/${t.id}`} aria-label={`קביעת תור: ${t.name}`}>קבעי תור</a>
    </li>
  )
}

function About({ photo }: { photo: string }) {
  return (
    <section class="about">
      <img src={photo} alt="אביטל אברמוב קונפינו" width="344" height="442" loading="lazy" />
      <div class="about-text">
        <h2>נעים להכיר,</h2>
        <p>אביטל אברמוב קונפינו, אומנית שמתעסקת בטיפוח הציפורניים, הגבות והריסים.</p>
        <p>פרפקציוניסטית שלא מתפשרת על איכות, אסתטיקה וסטריליות. שמה לה למטרה לטפל ולשרת ברמה גבוהה לכל לקוחה ותלמידה.</p>
        <p>אביטל התחילה להתעסק בתחום הגבות לפני 15 שנים, אחרי שהרסו לה את הגבות, ומאז הפכה לאחראית על שיקום הגבות של כל הסובבים אותה. את העסק פתחה ב-2016 כדי לעסוק בתחום הציפורניים. בתור כוססת ציפורניים היא לא הצליחה למצוא מישהי שתדע להתמודד עם הציפורניים שלה וכך נפתחה לעוד תחום מעבר לגבות.</p>
        <p>היום היא מעצבת ויוצרת גבות במראה טבעי בשיטת המיקרובליידינג. בתחום הציפורניים היא עובדת בשיטה של בניה משקמת לציפורניים פגועות והצליחה לעזור לעשרות נשים להפסיק לכסוס ציפורניים ולגלות את היד הנשית שתמיד חלמו עליה.</p>
        <p>מה עוד היא עושה בקליניקה? טיפולי הרמת גבות לתיקון צמיחה הפוכה, עיבוי והחלקת שיערות קופצות. טיפולי הרמת ריסים ולק ג'ל עם תיקון מבנה אנטומי.</p>
        <p>את הידע שלה היא גם מעבירה הלאה. לאביטל יש תואר ראשון בחינוך ותעודת הוראה והיא מעבירה הדרכות והשתלמויות במכללות ובקליניקה הפרטית שלה.</p>
        <p>אביטל כאן לשירותך, מוכנה להגשים לך חלום לגבות מושלמות, ריסים מהפנטות וידיים מטופחות ונשיות.</p>
        <a class="button ghost" href={waLink(CONTACT.phone, 'היי אביטל, ')}>צרי איתי קשר</a>
      </div>
    </section>
  )
}

/** Categories with a photo of their own on the home page. */
const PICTURED = ['brows', 'lashes', 'nails']

publicPages.get('/', async (c) => {
  const treatments = (await listTreatments(c.env.DB)).filter((t) => t.category !== 'courses')
  const tabs = (await listCategories(c.env.DB)).filter((k) => k.key !== COURSES && treatments.some((t) => t.category === k.key))
  // Shows only the chosen category, with no script.
  const filter = tabs.map((k) => `.services:has(#cat-${k.key}:checked) .item:not(.${k.key}){display:none}`).join('')
  const photo = await photos(c.env.DB)
  const gallery = [1, 2, 3, 4].map((n) => `gallery-${n}` as Slot)
  return c.html(
    <Layout title="דף בית" user={c.get('user')}>
      <section class="hero">
        <img src={photo.src('hero')} alt="" width="1200" height="800" />
        <h1>גבות, ריסים וציפורניים במראה טבעי</h1>
        <p>אביטל אברמוב קונפינו · עלי זהב</p>
        <p class="row">
          <a class="button" href="#book">לקביעת תור</a>
          <a class="button ghost" href={waLink(CONTACT.phone, 'היי אביטל, ')}>וואטסאפ</a>
        </p>
      </section>
      <section id="book" class="services">
        <h2>מה נעשה היום?</h2>
        <style>{filter}</style>
        <fieldset class="tabs">
          <legend class="sr">בחירת קטגוריה</legend>
          {tabs.map(({ key, name: label }, i) => (
            <label class={PICTURED.includes(key) ? 'pictured' : ''}>
              <input type="radio" name="cat" id={`cat-${key}`} checked={i === 0} />
              {PICTURED.includes(key) && <img src={photo.src(key as Slot)} alt="" width="500" height="500" />}
              {label}
            </label>
          ))}
        </fieldset>
        <ul class="items">{treatments.map((t) => <Row t={t} />)}</ul>
      </section>
      <section class="offer">
        <h2>חבילת מיקרובליידינג</h2>
        <p>{price(1600)}, בתוקף למשך 3 חודשים</p>
        <a class="button" href={waLink(CONTACT.phone, 'היי אביטל, אשמח לפרטים על חבילת המיקרובליידינג')}>לפרטים בוואטסאפ</a>
      </section>
      <section class="gallery">
        <h2>{gallery.every(photo.isOwn) ? 'העבודות שלי' : 'השראה'}</h2>
        <div>
          {gallery.map((slot) => <img src={photo.src(slot)} alt="" width="700" height="700" loading="lazy" />)}
        </div>
      </section>
      <section class="about intro">
        <img src={photo.src('portrait')} alt="אביטל אברמוב קונפינו" width="344" height="442" loading="lazy" />
        <div class="about-text">
          <h2>נעים להכיר,</h2>
          <p>אביטל אברמוב קונפינו, אומנית שמתעסקת בטיפוח הציפורניים, הגבות והריסים.</p>
          <p>פרפקציוניסטית שלא מתפשרת על איכות, אסתטיקה וסטריליות.</p>
          <a href="/about">לקרוא עוד</a>
        </div>
      </section>
      <section class="teaser">
        <h2>קורסים והשתלמויות</h2>
        <p>הדרכות והשתלמויות בקליניקה הפרטית ובמכללות.</p>
        <a class="button ghost" href="/courses">לכל הקורסים</a>
      </section>
    </Layout>,
  )
})

publicPages.get('/courses', async (c) => {
  const courses = (await listTreatments(c.env.DB)).filter((t) => t.category === 'courses')
  return c.html(
    <Layout title="קורסים" user={c.get('user')}>
      <section class="services">
        <h1>קורסים</h1>
        <div class="grid">{courses.map((t) => <Card t={t} />)}</div>
      </section>
    </Layout>,
  )
})

publicPages.get('/about', async (c) =>
  c.html(
    <Layout title="עלי" user={c.get('user')}>
      <About photo={(await photos(c.env.DB)).src('portrait')} />
    </Layout>,
  ),
)

publicPages.get('/photo/:slot', async (c) => {
  const row = await c.env.DB.prepare('SELECT type, data FROM photos WHERE slot = ?')
    .bind(c.req.param('slot'))
    .first<{ type: string; data: string }>()
  if (!row) return c.notFound()
  // The browser's own decoder: decoding in script would use up the free plan's CPU time.
  const image = await fetch(`data:${row.type};base64,${row.data}`)
  return new Response(image.body, {
    headers: {
      'content-type': row.type,
      'x-content-type-options': 'nosniff',
      // The address carries the upload time, so a new photo is a new address.
      'cache-control': 'public, max-age=31536000, immutable',
    },
  })
})

publicPages.get('/policies', (c) =>
  c.html(
    <Layout title="מדיניות" user={c.get('user')}>
      <section class="prose">
        <h1>מדיניות ביטולים</h1>
        <p>{CANCEL_POLICY}</p>
        <h2>פרטיות</h2>
        <p>לצורך קביעת תור נשמרים שם, טלפון, כתובת דוא"ל והיסטוריית התורים. המידע משמש לניהול התורים בלבד ואינו נמכר או מועבר לצד שלישי, למעט ספקי האחסון ושליחת הדוא"ל של האתר. פרטי התור (שם, טלפון וטיפול) נשמרים גם ביומן Google של העסק. לא נאסף מידע רפואי.</p>
        <p>הודעות פרסומיות נשלחות רק למי שאישרה זאת, ואפשר להסיר את עצמך בכל הודעה.</p>
        <p>לעיון, תיקון או מחיקה של הפרטים: <a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a></p>
        <p>האתר משתמש בעוגייה אחת, לצורך התחברות.</p>
        <h2>נגישות</h2>
        <p>האתר נבנה לפי עקרונות הנגישות: ניווט מקלדת, ניגודיות צבעים, טקסט חלופי לתמונות ומבנה כותרות ברור. נתקלת בקושי? אפשר לפנות אלינו בטלפון <a href={`tel:${CONTACT.phone}`}>{CONTACT.phone}</a> ונעזור.</p>
      </section>
    </Layout>,
  ),
)
