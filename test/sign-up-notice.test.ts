import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { createClient } from '../src/db/clients'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal } from '../src/lib/time'
import { codeFor, mails, post, signIn, wipe } from './helpers'

beforeEach(wipe)
const notices = async () => (await mails("dedupe_key LIKE 'signup:%'")) as { to_email: string; subject: string; body: string }[]
const profile = { first_name: 'דנה', last_name: 'לוי', phone: '050-1234567' }

describe('telling her that a customer signed up', () => {
  it('happens once, the first time an imported customer signs in', async () => {
    const client = await createClient(env.DB, { name: 'דנה לוי', phone: '0501234567', email: 'dana@x.com' })
    expect(await notices()).toEqual([])
    await signIn('dana@x.com')
    await signIn('dana@x.com')
    const [mail, ...more] = await notices()
    expect(more).toEqual([])
    expect(mail!.to_email).toBe('avital546@gmail.com')
    expect(mail!.subject).toContain('דנה לוי')
    expect(mail!.body).toContain('0501234567')
    expect(mail!.body).toContain(`/admin/clients/${client.id}`)
  })

  it('waits for a new customer to give a name and phone', async () => {
    const cookie = await signIn('new@x.com')
    expect(await notices()).toEqual([])
    await post('/signup', { ...profile, next: '/account' }, cookie)
    expect(await notices()).toHaveLength(1)
  })

  it('covers signing up by booking', async () => {
    const from = addDays(toLocal(Date.now()).date, 3)
    const start = [...(await openSlots(env.DB, (await getTreatment(env.DB, 3))!, from, addDays(from, 14), Date.now())).values()][0]![0]!
    const details = { ...profile, start: String(start), email: 'book@x.com', policy: 'on' }
    await post('/book/3/details', details)
    await post('/book/3/confirm', { ...details, code: await codeFor('book@x.com') })
    expect(await notices()).toHaveLength(1)
  })

  it('says nothing about her own sign-ins', async () => {
    await createClient(env.DB, { name: 'מנהלת', phone: '0509999999', email: 'owner@example.com' })
    await signIn('owner@example.com')
    expect(await notices()).toEqual([])
  })
})
