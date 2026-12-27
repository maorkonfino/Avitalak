import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { openSlots } from '../src/db/open'
import { getTreatment, type Treatment } from '../src/db/treatments'
import { addDays, toLocal, toUtc } from '../src/lib/time'
import { get, post, signIn, wipe } from './helpers'

let owner: string
let treatment: Treatment
let date: string

beforeEach(async () => {
  await wipe()
  owner = await signIn('owner@example.com')
  treatment = (await getTreatment(env.DB, 3))!
  const from = addDays(toLocal(Date.now()).date, 3)
  date = [...(await openSlots(env.DB, treatment, from, addDays(from, 14), Date.now()))][0]![0]
})

const page = async (path: string) => (await get(path, owner)).text()
const columns = (html: string) => html.match(/class="cal-day/g)!.length
const book = (time: string) => post('/admin/appointments', { treatment: '3', date, time, name: 'נועה', phone: '0503333333' }, owner)
const sunday = () => addDays(date, -new Date(`${date}T00:00:00Z`).getUTCDay())

describe('management calendar', () => {
  it('opens on the week, Sunday first, all seven days even when closed', async () => {
    const html = await page(`/admin?date=${date}`)
    expect(columns(html)).toBe(7)
    expect(html).toContain(`date=${sunday()}&amp;view=day`)
    expect(html).not.toContain('תצוגת שבוע')
    expect(html).not.toContain('תצוגת יום')
  })
  it('books by hand into closed hours, on a closed day too', async () => {
    const saturday = addDays(sunday(), 6)
    const html = await page(`/admin?date=${date}`)
    expect(html).toContain(`/admin/appointments/new?date=${saturday}&amp;time=08%3A00`)
    expect(html).not.toContain('סגור')
    await post('/admin/appointments', { treatment: '3', date: saturday, time: '08:00', name: 'נועה', phone: '0503333333' }, owner)
    expect((await env.DB.prepare('SELECT start_ms FROM appointments').first<{ start_ms: number }>())?.start_ms).toBe(toUtc(saturday, 480))
  })
  it('names the whole week in the title', async () => {
    const day = new Intl.DateTimeFormat('he-IL', { timeZone: 'UTC', day: 'numeric', month: 'long' })
    const utc = (d: string) => new Date(`${d}T00:00:00Z`)
    const html = await page(`/admin?date=${date}`)
    expect(html).toContain(`<h1>${day.formatRange(utc(sunday()), utc(addDays(sunday(), 6)))}</h1>`)
  })
  it('shows one day when it is asked for, with the way back', async () => {
    const html = await page(`/admin?date=${date}&view=day`)
    expect(columns(html)).toBe(1)
    expect(html).toContain('חזרה לשבוע')
  })
  it('opens a new appointment straight from a time, all on one screen', async () => {
    expect(await page(`/admin?date=${date}`)).toContain(`/admin/appointments/new?date=${date}&amp;time=10%3A30`)
    const form = await page(`/admin/appointments/new?date=${date}&time=10:30`)
    expect(form).toContain('value="10:30"')
    for (const name of ['treatment', 'date', 'time', 'name', 'phone']) expect(form).toContain(`name="${name}"`)
  })
  it('offers no blocking: that is done in her own calendar', async () => {
    const html = await page(`/admin?date=${date}`)
    expect(html).not.toContain('חסימ')
    expect((await get('/admin/add', owner)).status).toBe(404)
  })
  it('places an appointment at its time and length', async () => {
    await book('09:00')
    // The grid starts at 08:00, one pixel a minute.
    expect(await page(`/admin?date=${date}`)).toContain(`top:60px;height:${treatment.duration_min}px`)
  })
  it('shows when Google says she is busy', async () => {
    await env.DB.prepare('INSERT INTO calendar_busy VALUES (?, ?)').bind(toUtc(date, 600), toUtc(date, 660)).run()
    expect(await page(`/admin?date=${date}`)).toContain('תפוס')
  })
  it('has its own header, without the shop front around it', async () => {
    const html = await page('/admin')
    expect(html).not.toContain('<footer>')
    expect(html).toContain('href="/">לאתר</a>')
  })
})
