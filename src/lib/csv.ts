export type ImportedClient = { name: string; email: string; phone: string; optIn: boolean }

function rows(text: string): string[][] {
  const out: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (quoted) {
      if (ch !== '"') cell += ch
      else if (text[i + 1] === '"') { cell += '"'; i++ }
      else quoted = false
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++
      row.push(cell)
      out.push(row)
      row = []
      cell = ''
    } else cell += ch
  }
  if (cell || row.length) out.push([...row, cell])
  return out
}

/** Reads a Wix contacts export (English or Hebrew headers). Returns [] if the columns are unknown. */
export function parseClientsCsv(text: string): ImportedClient[] {
  const [header, ...data] = rows(text.replace(/^\uFEFF/, ''))
  if (!header) return []
  const names = header.map((h) => h.trim().toLowerCase())
  const column = (...wanted: string[]) => names.findIndex((n) => wanted.some((w) => n === w || n.replace(/ \d+$/, '') === w))
  const first = column('first name', 'שם פרטי')
  const last = column('last name', 'שם משפחה')
  const full = column('name', 'full name', 'שם', 'שם מלא')
  const email = column('email', 'דוא"ל', 'אימייל')
  const phone = column('phone', 'טלפון')
  const consent = names.findIndex((n) => n.includes('subscriber status') || n.includes('מנוי'))
  if ((email < 0 && phone < 0) || (first < 0 && full < 0)) return []
  // Wix prefixes numbers that start with + with an apostrophe.
  const at = (r: string[], i: number) => (i < 0 ? '' : (r[i] ?? '').trim().replace(/^'/, ''))
  return data.flatMap((r) => {
    const name = (at(r, full) || `${at(r, first)} ${at(r, last)}`).trim().slice(0, 80)
    const mail = at(r, email).toLowerCase()
    const tel = at(r, phone)
    if (!mail && !tel) return []
    const status = at(r, consent).toLowerCase()
    return [{ name: name || mail || tel, email: mail, phone: tel, optIn: status === 'subscribed' || status === 'מנוי' }]
  })
}
