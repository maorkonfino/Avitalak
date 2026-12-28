import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin'
import { defineConfig } from 'vitest/config'

export default defineConfig(async () => ({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: './wrangler.jsonc' },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations('./migrations'),
          SESSION_SECRET: 'test-secret',
          ADMIN_EMAILS: 'owner@example.com',
          SITE_URL: 'http://site.test',
          // Off unless a test turns it on, whatever .dev.vars holds.
          TEXTME_USERNAME: '',
          TEXTME_TOKEN: '',
        },
      },
    }),
  ],
  test: { setupFiles: ['./test/setup.ts'] },
}))
