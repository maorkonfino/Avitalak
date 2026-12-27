import type { Child } from 'hono/jsx'
import type { User } from '../env'
import { toClock } from '../lib/time'
import { Layout } from '../pages/layout'

const SECTIONS = [
  ['/admin', 'יומן'],
  ['/admin/treatments', 'טיפולים'],
  ['/admin/hours', 'שעות'],
  ['/admin/clients', 'לקוחות'],
  ['/admin/messages', 'הודעות'],
  ['/admin/photos', 'תמונות'],
  ['/admin/waitlist', 'המתנה'],
  ['/admin/returning', 'לחזרה'],
  ['/admin/summary', 'סיכום'],
  ['/admin/settings', 'הגדרות'],
]

export function AdminLayout({ title, user, children, notice, error, bare }: {
  title: string; user: User | null; children?: Child; notice?: string; error?: string
  /** The page brings its own heading. */
  bare?: boolean
}) {
  return (
    <Layout title={title} user={user} admin>
      <nav class="subnav" aria-label="ניהול">
        {SECTIONS.map(([href, label]) => <a href={href} aria-current={label === title ? 'page' : undefined}>{label}</a>)}
      </nav>
      {!bare && <h1>{title}</h1>}
      {notice && <p class="notice" role="status">{notice}</p>}
      {error && <p class="error" role="alert">{error}</p>}
      {children}
    </Layout>
  )
}

export function NoteForm({ id, note, back }: { id: number; note: string; back?: 'client' }) {
  return (
    <form method="post" action={`/admin/appointments/${id}/note`}>
      {back && <input type="hidden" name="back" value={back} />}
      <label>הערה לביקור (רק את רואה)<textarea name="note" maxlength={500}>{note}</textarea></label>
      <button class="ghost">שמירת הערה</button>
    </form>
  )
}

const QUARTERS = Array.from({ length: (23 - 6) * 4 + 1 }, (_, i) => toClock(6 * 60 + i * 15))

/** A list rather than the browser's time field, which shows AM and PM on an English-language device. */
export function TimeSelect({ name, value = '', required, label }: { name: string; value?: string; required?: boolean; label?: string }) {
  const times = !value || QUARTERS.includes(value) ? QUARTERS : [...QUARTERS, value].sort()
  return (
    <select name={name} required={required} aria-label={label} dir="ltr">
      <option value="">--:--</option>
      {times.map((t) => <option value={t} selected={t === value}>{t}</option>)}
    </select>
  )
}

export const toMinutes = (v: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(v)
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return null
  return Number(m[1]) * 60 + Number(m[2])
}

export { toClock }

export const shortDate = (date: string) => date.split('-').reverse().join('.')
