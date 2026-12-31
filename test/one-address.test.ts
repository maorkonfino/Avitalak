import { env } from 'cloudflare:test'
import { describe, expect, it } from 'vitest'
import { app } from '../src/index'

// A sign-in is remembered per address, and the links in her messages use one of them.
const live = () => ({ ...env, SITE_URL: 'https://avitalak.co.il' })
const open = (url: string, method = 'GET') => app.request(url, { method }, live())

describe('one address for the site', () => {
  it.each([
    'https://www.avitalak.co.il/account?done=moved',
    'https://avitalak.avitalak.workers.dev/account?done=moved',
    'http://avitalak.co.il/account?done=moved',
  ])('sends %s to it', async (url) => {
    const res = await open(url)
    expect(res.status).toBe(301)
    expect(res.headers.get('location')).toBe('https://avitalak.co.il/account?done=moved')
  })

  it('leaves its own address, local work and posted forms alone', async () => {
    expect((await open('https://avitalak.co.il/about')).status).toBe(200)
    expect((await open('http://localhost/about')).status).toBe(200)
    expect((await open('https://www.avitalak.co.il/login', 'POST')).status).not.toBe(301)
  })
})
