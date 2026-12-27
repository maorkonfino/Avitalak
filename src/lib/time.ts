const ZONE = 'Asia/Jerusalem'
const MINUTE = 60_000

// Building a formatter is the expensive part, so there is one per isolate.
const parts = new Intl.DateTimeFormat('en-US', {
  timeZone: ZONE,
  hourCycle: 'h23',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
})

const heFormat = new Intl.DateTimeFormat('he-IL', {
  timeZone: ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
  hour: '2-digit',
  minute: '2-digit',
})

/** Local wall-clock time of `ms`, expressed as if it were UTC. */
function wall(ms: number): number {
  const p: Record<string, number> = {}
  for (const { type, value } of parts.formatToParts(ms)) p[type] = Number(value)
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!)
}

export function toUtc(date: string, minutes: number): number {
  const target = Date.parse(`${date}T00:00:00Z`) + minutes * MINUTE
  const guess = target - (wall(target) - target)
  return target - (wall(guess) - guess)
}

export function toLocal(ms: number): { date: string; minutes: number; weekday: number } {
  const d = new Date(wall(ms))
  return {
    date: d.toISOString().slice(0, 10),
    minutes: d.getUTCHours() * 60 + d.getUTCMinutes(),
    weekday: d.getUTCDay(),
  }
}

export function addDays(date: string, n: number): string {
  const d = new Date(`${date}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + n)
  return d.toISOString().slice(0, 10)
}

export function formatHe(ms: number): string {
  return heFormat.format(ms)
}

export const toClock = (min: number) => `${String(Math.floor(min / 60)).padStart(2, '0')}:${String(min % 60).padStart(2, '0')}`
