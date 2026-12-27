import { beforeAll, describe, expect, it } from 'vitest'
import { get, post, signIn } from './helpers'

let owner: string
const page = async (path: string, cookie = '') => (await get(path, cookie)).text()
const save = (intro: string, full: string, cookie = owner) => post('/admin/settings/about', { intro, full }, cookie)

beforeAll(async () => {
  owner = await signIn('owner@example.com')
})

describe('the words about her', () => {
  it('are offered for editing as they appear today', async () => {
    const html = await page('/admin/settings', owner)
    expect(html).toContain('action="/admin/settings/about"')
    expect(html).toContain('פרפקציוניסטית')
    expect(html).toContain('כוססת ציפורניים')
  })

  it('change on the main page and on the about page, keeping her paragraphs', async () => {
    expect((await save('קצר וחדש', 'פסקה ראשונה\r\nשורה נוספת\r\n\r\n\r\nפסקה <b>שנייה</b>')).status).toBe(302)
    expect(await page('/')).toContain('<p class="pre">קצר וחדש</p>')
    expect(await page('/')).not.toContain('פרפקציוניסטית')
    expect(await page('/about')).toContain('<p class="pre">פסקה ראשונה\nשורה נוספת</p><p class="pre">פסקה &lt;b&gt;שנייה&lt;/b&gt;</p>')
  })

  it('go back to the original when a box is emptied', async () => {
    await save('', '  ')
    expect(await page('/')).toContain('פרפקציוניסטית')
    expect(await page('/about')).toContain('כוססת ציפורניים')
  })

  it('refuse more than fits, and anyone but her', async () => {
    expect((await save('א'.repeat(5000), '')).status).toBe(400)
    const client = await signIn('client@x.com')
    expect((await save('פריצה', 'פריצה', client)).status).not.toBe(302)
    expect(await page('/')).not.toContain('פריצה')
  })
})

describe('the main page', () => {
  it('leaves the courses to their own page', async () => {
    const html = await page('/')
    expect(html).not.toContain('class="teaser"')
    expect(html).toContain('href="/courses"')
  })
})

describe('the heading above the words', () => {
  const heading = (title: string) => post('/admin/settings/about', { title, intro: '', full: '' }, owner)

  it('is hers to change too, and comes back when emptied', async () => {
    expect(await page('/admin/settings', owner)).toContain('name="title" value="נעים להכיר,"')
    await heading('קצת עליי')
    expect(await page('/')).toContain('<h2>קצת עליי</h2>')
    expect(await page('/about')).toContain('<h2>קצת עליי</h2>')
    await heading('')
    expect(await page('/about')).toContain('<h2>נעים להכיר,</h2>')
  })
})
