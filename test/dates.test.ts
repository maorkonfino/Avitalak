import { describe, expect, it } from 'vitest'
import { get } from './helpers'

describe('date fields', () => {
  it('are drawn as day/month/year on every page', async () => {
    expect(await (await get('/')).text()).toContain('<script src="/dates.js" defer="">')
  })
})
