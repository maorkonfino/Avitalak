import { env } from 'cloudflare:test'
import { beforeEach, describe, expect, it } from 'vitest'
import { book } from '../src/db/appointments'
import { createClient } from '../src/db/clients'
import { getTreatment } from '../src/db/treatments'
import { get, signIn, wipe } from './helpers'

beforeEach(wipe)

describe('cancelling from her account', () => {
  it('asks in a popup, and adds no button to the page', async () => {
    const client = await createClient(env.DB, { name: 'דנה לוי', phone: '0501234567', email: 'dana@x.com' })
    const id = (await book(env.DB, { clientId: client.id, treatment: (await getTreatment(env.DB, 3))!, startMs: Date.now() + 5 * 86_400_000 }))!
    const html = await (await get('/account', await signIn('dana@x.com'))).text()
    expect(html).toContain(`popovertarget="cancel-${id}"`)
    expect(html).toMatch(new RegExp(`<div id="cancel-${id}" popover="auto" class="confirm">.*?לבטל את התור\\?.*?action="/account/${id}/cancel"`, 's'))
    expect(html).not.toContain('<details')
  })
})
