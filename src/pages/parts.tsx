import { formatHe, toLocal } from '../lib/time'

const dayLabel = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'numeric' })

export const clock = (ms: number) => {
  const { minutes } = toLocal(ms)
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`
}

/** A strip of the days with free times, then the times of the chosen day. */
export function SlotPicker({ open, date, href, action, method, submit, hidden = {} }: {
  hidden?: Record<string, string>
  open: Map<string, number[]>
  date: string
  href: (date: string) => string
  action: string
  method: 'get' | 'post'
  submit: string
}) {
  if (!open.size) return <p class="notice">אין כרגע זמנים פנויים.</p>
  const times = open.get(date) ?? []
  return (
    <>
      <nav class="days" aria-label="בחירת יום">
        {[...open.keys()].map((d) => (
          <a href={href(d)} class={d === date ? 'on' : ''} aria-current={d === date ? 'date' : undefined}>
            {dayLabel.format(new Date(`${d}T00:00:00Z`))}
          </a>
        ))}
      </nav>
      <form method={method} action={action}>
        {Object.entries(hidden).map(([name, value]) => <input type="hidden" name={name} value={value} />)}
        <fieldset class="slots">
          <legend class="sr">בחירת שעה</legend>
          {times.map((ms) => (
            <label>
              <input type="radio" name="start" value={String(ms)} required />
              {clock(ms)}
            </label>
          ))}
        </fieldset>
        {times.length > 0 && <button>{submit}</button>}
      </form>
    </>
  )
}

export function CodeForm({ action, email, hidden, error }: { action: string; email: string; hidden: Record<string, string>; error?: string }) {
  return (
    <section class="panel">
      <h1>בדקי את המייל</h1>
      <p>שלחנו קוד בן 6 ספרות אל <bdi>{email}</bdi>. הוא תקף ל-10 דקות.</p>
      {error && <p class="error" role="alert">{error}</p>}
      <form method="post" action={action}>
        {Object.entries(hidden).map(([name, value]) => <input type="hidden" name={name} value={value} />)}
        <label>
          קוד
          <input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength={6} required />
        </label>
        <button>אישור</button>
      </form>
    </section>
  )
}

export { formatHe }
