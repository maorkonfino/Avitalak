const DETAILS = 'טיפול: {{treatment}}\nמועד: {{when}}\nכתובת: {{address}}\nמחיר: {{price}}'
const SIGN = '\n\nאביטל'

export const DEFAULT_TEMPLATES = {
  booked: {
    label: 'אישור תור',
    subject: 'התור שלך נקבע',
    body: `שלום {{name}},\n\nהתור שלך נקבע.\n\n${DETAILS}\n\nביטול או שינוי עד 24 שעות לפני התור: {{link}}${SIGN}`,
  },
  moved: {
    label: 'שינוי תור',
    subject: 'התור שלך עודכן',
    body: `שלום {{name}},\n\nהתור שלך עודכן.\n\n${DETAILS}\n\n{{link}}${SIGN}`,
  },
  cancelled: {
    label: 'ביטול תור',
    subject: 'התור שלך בוטל',
    body: `שלום {{name}},\n\nהתור בוטל.\n\n${DETAILS}\n\nלקביעת תור חדש: {{link}}${SIGN}`,
  },
  reminder: {
    label: 'תזכורת יום לפני',
    subject: 'תזכורת: יש לך תור מחר',
    body: `שלום {{name}},\n\nתזכורת לתור מחר.\n\n${DETAILS}\n\nנתראה!${SIGN}`,
  },
  freed: {
    label: 'תור התפנה (רשימת המתנה)',
    subject: 'התפנה תור',
    body: `שלום {{name}},\n\nהתפנה מקום ב-{{when}} ({{treatment}}).\nכתובת: {{address}}\nהמקום נשמר לראשונה שקובעת: {{link}}${SIGN}`,
  },
  admin_notice: {
    label: 'הודעה אלייך על שינוי',
    subject: '{{event}}: {{name}}, {{when}}',
    body: '{{event}}\n\nלקוחה: {{name}}\nטלפון: {{phone}}\n' + DETAILS + '\n\n{{link}}',
  },
}

export type TemplateKey = keyof typeof DEFAULT_TEMPLATES

const fill = (text: string, vars: Record<string, string>) => text.replace(/\{\{(\w+)\}\}/g, (all, k) => vars[k] ?? all)

export async function getTemplate(db: D1Database, key: TemplateKey): Promise<{ subject: string; body: string }> {
  const saved = await db.prepare('SELECT subject, body FROM templates WHERE key = ?').bind(key).first<{ subject: string; body: string }>()
  return saved ?? { subject: DEFAULT_TEMPLATES[key].subject, body: DEFAULT_TEMPLATES[key].body }
}

export async function render(db: D1Database, key: TemplateKey, vars: Record<string, string>) {
  const t = await getTemplate(db, key)
  return { subject: fill(t.subject, vars), body: fill(t.body, vars) }
}

export { fill }
