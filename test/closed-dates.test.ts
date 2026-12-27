import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import { addDays, toLocal } from '../src/lib/time'
import { get, post, signIn } from './helpers'

let owner: string
const today = toLocal(Date.now()).date
const close = (date: string, to: string) => post('/admin/hours/override', { date, to, kind: 'closed' }, owner)
const closed = () => env.DB.prepare('SELECT count(*) AS n FROM overrides').first<number>('n')

beforeAll(async () => {
  owner = await signIn('owner@example.com')
})

describe('closing dates', () => {
  it('works for a long stretch, far ahead, and shows it all so it can be undone', async () => {
    const [from, to] = [addDays(today, 500), addDays(today, 700)]
    expect((await close(from, to)).status).toBe(302)
    expect(await closed()).toBe(201)
    expect(await (await get('/admin/hours', owner)).text()).toContain(to.split('-').reverse().join('.'))
  })

  it('takes single days in April or May, as her form sends them', async () => {
    for (const days of [105, 140]) {
      const date = addDays(today, days)
      const res = await post('/admin/hours/override', { date, to: '', kind: 'closed', start: '', end: '' }, owner)
      expect(res.status).toBe(302)
      expect(await env.DB.prepare('SELECT closed FROM overrides WHERE date = ?').bind(date).first('closed')).toBe(1)
      expect(await (await get(res.headers.get('location')!, owner)).text()).toContain(date.split('-').reverse().join('.'))
    }
  })

  it('still catches a mistyped year', async () => {
    expect((await close(today, addDays(today, 30_000))).status).toBe(400)
  })
})
