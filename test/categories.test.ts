import { env } from 'cloudflare:test'
import { beforeAll, describe, expect, it } from 'vitest'
import { get, post, signIn } from './helpers'

let owner: string
beforeAll(async () => {
  owner = await signIn('owner@example.com')
})

const page = async (path: string, cookie = '') => (await get(path, cookie)).text()
const key = async (name: string) =>
  (await env.DB.prepare('SELECT key FROM categories WHERE name = ?').bind(name).first<{ key: string }>())?.key
const treatment = (category: string) =>
  post('/admin/treatments', { name: 'עיסוי פנים', category, duration: '45', price: '99', sort: '5', active: 'on' }, owner)

describe('treatment categories', () => {
  it('starts with the six there were', async () => {
    const { n } = (await env.DB.prepare('SELECT count(*) AS n FROM categories').first<{ n: number }>())!
    expect(n).toBe(6)
    expect(await page('/admin/treatments?categories=1', owner)).toContain('ציפורניים')
  })

  it('adds one, which can hold treatments and then gets its own tab on the home page', async () => {
    await post('/admin/categories', { name: 'טיפולי פנים' }, owner)
    const added = (await key('טיפולי פנים'))!
    expect(await page('/admin/treatments?new=1', owner)).toContain(`value="${added}"`)
    expect(await page('/')).not.toContain('טיפולי פנים') // nothing in it yet
    expect((await treatment(added)).status).toBe(302)
    const home = await page('/')
    expect(home).toContain('טיפולי פנים')
    expect(home).toContain(`.services:has(#cat-${added}:checked) .item:not(.${added})`)
    expect(home).toContain(`class="item ${added}"`)
  })

  it('renames one', async () => {
    await post(`/admin/categories/${await key('טיפולי פנים')}`, { name: 'פנים' }, owner)
    expect(await page('/')).toContain('פנים')
    expect(await key('טיפולי פנים')).toBeUndefined()
  })

  it('deletes only an empty one, and never the courses page', async () => {
    const full = (await key('פנים'))!
    expect((await post(`/admin/categories/${full}/delete`, {}, owner)).status).toBe(400)
    expect((await post('/admin/categories/courses/delete', {}, owner)).status).toBe(400)
    await post('/admin/categories', { name: 'ריקה' }, owner)
    await post(`/admin/categories/${await key('ריקה')}/delete`, {}, owner)
    expect(await key('ריקה')).toBeUndefined()
    expect(await key('פנים')).toBeDefined()
  })

  it('refuses a treatment in a category that does not exist, and a nameless category', async () => {
    expect((await treatment('nope')).status).toBe(400)
    expect((await post('/admin/categories', { name: '  ' }, owner)).status).toBe(400)
  })
})
