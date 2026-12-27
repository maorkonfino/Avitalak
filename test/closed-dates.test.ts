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

describe('the list of closed dates', () => {
  const he = (d: string) => d.split('-').reverse().join('.')
  const list = async () => (await (await get('/admin/hours', owner)).text()).split('class="list closed-dates"')[1]!.split('</ul>')[0]!
  const rows = async () => [...(await list()).matchAll(/<span>(.*?)<\/span>/g)].map((m) => m[1])
  const day = (n: number) => addDays(today, n)

  it('shows days that follow each other as one range', async () => {
    await env.DB.exec('DELETE FROM overrides')
    await close(day(10), day(27))
    await close(day(28), '')
    await close(day(30), '')
    await post('/admin/hours/override', { date: day(31), kind: 'open', start: '10:00', end: '14:00' }, owner)
    expect(await rows()).toEqual([
      `${he(day(10))} – ${he(day(28))}: סגור`,
      `${he(day(30))}: סגור`,
      `${he(day(31))}: פתוח 10:00–14:00 · שוהם`,
    ])
  })

  it('removes the whole range at once, and nothing else', async () => {
    expect(await list()).toContain(`name="from" value="${day(10)}"`)
    await post('/admin/hours/override/remove', { from: day(10), to: day(28) }, owner)
    expect(await rows()).toEqual([`${he(day(30))}: סגור`, `${he(day(31))}: פתוח 10:00–14:00 · שוהם`])
  })
})
