/** Her own words about herself, edited in the settings. Until then, these. */
export const ABOUT = {
  title: 'נעים להכיר,',
  intro: `אביטל אברמוב קונפינו, אומנית שמתעסקת בטיפוח הציפורניים, הגבות והריסים.

פרפקציוניסטית שלא מתפשרת על איכות, אסתטיקה וסטריליות.`,
  full: `אביטל אברמוב קונפינו, אומנית שמתעסקת בטיפוח הציפורניים, הגבות והריסים.

פרפקציוניסטית שלא מתפשרת על איכות, אסתטיקה וסטריליות. שמה לה למטרה לטפל ולשרת ברמה גבוהה לכל לקוחה ותלמידה.

אביטל התחילה להתעסק בתחום הגבות לפני 15 שנים, אחרי שהרסו לה את הגבות, ומאז הפכה לאחראית על שיקום הגבות של כל הסובבים אותה. את העסק פתחה ב-2016 כדי לעסוק בתחום הציפורניים. בתור כוססת ציפורניים היא לא הצליחה למצוא מישהי שתדע להתמודד עם הציפורניים שלה וכך נפתחה לעוד תחום מעבר לגבות.

היום היא מעצבת ויוצרת גבות במראה טבעי בשיטת המיקרובליידינג. בתחום הציפורניים היא עובדת בשיטה של בניה משקמת לציפורניים פגועות והצליחה לעזור לעשרות נשים להפסיק לכסוס ציפורניים ולגלות את היד הנשית שתמיד חלמו עליה.

מה עוד היא עושה בקליניקה? טיפולי הרמת גבות לתיקון צמיחה הפוכה, עיבוי והחלקת שיערות קופצות. טיפולי הרמת ריסים ולק ג'ל עם תיקון מבנה אנטומי.

את הידע שלה היא גם מעבירה הלאה. לאביטל יש תואר ראשון בחינוך ותעודת הוראה והיא מעבירה הדרכות והשתלמויות במכללות ובקליניקה הפרטית שלה.

אביטל כאן לשירותך, מוכנה להגשים לך חלום לגבות מושלמות, ריסים מהפנטות וידיים מטופחות ונשיות.`,
}

export type AboutKey = keyof typeof ABOUT

export const ABOUT_MAX = 4000

const stored = (key: AboutKey) => `about-${key}`

export async function aboutText(db: D1Database, key: AboutKey): Promise<string> {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(stored(key)).first<{ value: string }>()
  return row?.value ?? ABOUT[key]
}

/** An emptied box brings the original back. */
export async function saveAbout(db: D1Database, key: AboutKey, text: string): Promise<void> {
  const value = text.replace(/\r\n?/g, '\n').trim()
  await (value
    ? db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(stored(key), value)
    : db.prepare('DELETE FROM settings WHERE key = ?').bind(stored(key))
  ).run()
}

export const paragraphs = (text: string) => text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean)
