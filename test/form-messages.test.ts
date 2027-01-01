import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { openSlots } from '../src/db/open'
import { getTreatment } from '../src/db/treatments'
import { addDays, toLocal } from '../src/lib/time'
import { createClient } from '../src/db/clients'
import { get, signIn, wipe } from './helpers'

beforeEach(wipe)

async function detailsPage() {
  const from = addDays(toLocal(Date.now()).date, 3)
  const open = await openSlots(env.DB, (await getTreatment(env.DB, 3))!, from, addDays(from, 14), Date.now())
  return (await get(`/book/3/details?start=${[...open][0]![1][0]}`, await signIn('dana@x.com'))).text()
}

describe('booking form', () => {
  it('keeps the box short, with the policy above it', async () => {
    const html = await detailsPage()
    expect(html).toContain('>קראתי ואני מאשרת את מדיניות הביטולים</label>')
    expect(html.indexOf('ביטול מאוחר יותר')).toBeLessThan(html.indexOf('name="policy"'))
  })
  it('says what the box is for when it is left empty', async () => {
    expect(await detailsPage()).toContain('data-error="יש לאשר את מדיניות הביטולים"')
  })
  it('loads the Hebrew messages for unfilled fields', async () => {
    expect(await detailsPage()).toContain('src="/forms.js"')
  })
})

describe('footer', () => {
  it('links to her Instagram profile', async () => {
    expect(await (await get('/')).text()).toContain('href="https://www.instagram.com/avita.lak/"')
  })
})

describe('footer Facebook', () => {
  it('links to her Facebook page', async () => {
    expect(await (await get('/')).text()).toContain('href="https://www.facebook.com/ak.avital"')
  })
})

describe('client page actions', () => {
  it('shows editing and deleting as matching buttons', async () => {
    const owner = await signIn('owner@example.com')
    const { id } = await createClient(env.DB, { name: 'דנה', phone: '0501234567' })
    const html = await (await get(`/admin/clients/${id}`, owner)).text()
    expect(html).toMatch(/class="action"[^>]*><summary class="button ghost">עריכת פרטים/)
    expect(html).toMatch(/class="action"[^>]*><summary class="button danger">מחיקת הלקוחה/)
  })
})
