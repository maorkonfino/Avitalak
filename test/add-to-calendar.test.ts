import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { book } from '../src/db/appointments'
import { createClient } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import { toUtc } from '../src/lib/time'
import { get, signIn, wipe } from './helpers'

let id: number
let cookie: string
beforeEach(async () => {
  await wipe()
  const client = await createClient(env.DB, { name: 'דנה לוי', phone: '0501234567', email: 'dana@x.com' })
  id = (await book(env.DB, { clientId: client.id, treatment: (await getTreatment(env.DB, 3))!, startMs: toUtc('2027-06-01', 600), }))!
  cookie = await signIn('dana@x.com')
})

describe('adding an appointment to the client calendar', () => {
  it('is offered in her account, for Google and for the phone', async () => {
    const html = await (await get('/account', cookie)).text()
    expect(html).toContain(`href="/account/${id}/calendar.ics"`)
    expect(html).toContain('https://calendar.google.com/calendar/render?action=TEMPLATE')
    expect(html).toContain('dates=20270601T070000Z%2F20270601T073000Z')
  })

  it('gives a calendar file of the appointment to its owner only', async () => {
    const res = await get(`/account/${id}/calendar.ics`, cookie)
    expect(res.headers.get('content-type')).toContain('text/calendar')
    const file = await res.text()
    expect(file).toContain('DTSTART:20270601T070000Z\r\n')
    expect(file).toContain('DTEND:20270601T073000Z\r\n')
    expect(file).toContain('SUMMARY:הרמת גבות')
    // A comma in the address would otherwise cut it short.
    expect(file).toMatch(/LOCATION:.*\\,/)
    expect((await get(`/account/${id}/calendar.ics`, await signIn('other@x.com'))).status).toBe(404)
    expect((await get(`/account/${id}/calendar.ics`)).status).toBe(302)
  })
})
