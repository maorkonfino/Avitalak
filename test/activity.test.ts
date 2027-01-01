import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createClient } from '../src/db/clients'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal } from '../src/lib/time'
import { confirmToken } from '../src/mail/confirm'
import { getAppointment } from '../src/db/appointments'
import { cleanUp } from '../src/mail/jobs'
import { get, post, signIn, wipe } from './helpers'

const DAY = 86_400_000
let client: number
beforeEach(async () => {
  await wipe()
  client = (await createClient(env.DB, { name: 'דנה לוי', phone: '0501234567', email: 'dana@x.com' })).id
})
const kinds = async () => (await env.DB.prepare('SELECT kind FROM activity ORDER BY id').all<{ kind: string }>()).results.map((r) => r.kind)

describe('what customers do', () => {
  it('records signing up, and one visit a day', async () => {
    const cookie = await signIn('dana@x.com')
    await get('/', cookie)
    await get('/account', cookie)
    expect(await kinds()).toEqual(['signup', 'visit'])
  })

  it('records booking, approving and cancelling', async () => {
    const cookie = await signIn('dana@x.com')
    const from = addDays(toLocal(Date.now()).date, 3)
    const start = [...(await openSlots(env.DB, (await getTreatment(env.DB, 3))!, from, addDays(from, 14), Date.now())).values()][0]![0]!
    await post('/book/3/details', { start: String(start), first_name: 'דנה', last_name: 'לוי', phone: '050-1234567', policy: 'on' }, cookie)
    const id = (await env.DB.prepare('SELECT id FROM appointments').first<number>('id'))!
    const token = await confirmToken(env, (await getAppointment(env.DB, id))!)
    await post(`/confirm/${token}`, {})
    await post(`/confirm/${token}`, {})
    await post(`/account/${id}/cancel`, {}, cookie)
    expect((await kinds()).filter((k) => k !== 'signup' && k !== 'visit')).toEqual(['booked', 'approved', 'cancelled'])
  })

  it('does not record her own visits', async () => {
    await createClient(env.DB, { name: 'מנהלת', phone: '0509999999', email: 'owner@example.com' })
    await get('/', await signIn('owner@example.com'))
    expect(await kinds()).toEqual([])
  })

  it('is listed for her, two months back, and dropped after that', async () => {
    const owner = await signIn('owner@example.com')
    const add = (kind: string, at: number) => env.DB.prepare('INSERT INTO activity (client_id, kind, at_ms) VALUES (?, ?, ?)').bind(client, kind, at).run()
    await add('visit', Date.now() - DAY)
    await add('cancelled', Date.now() - 70 * DAY)
    const html = await (await get('/admin/activity', owner)).text()
    expect(html).toContain('דנה לוי')
    expect(html).toContain(`href="/admin/clients/${client}"`)
    expect(html).toContain('כניסה לאתר · 1')
    expect(html).toContain('ביטול תור · 0')
    await cleanUp(env, Date.now())
    expect(await kinds()).toEqual(['visit'])
  })
})
