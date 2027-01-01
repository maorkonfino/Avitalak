import { applyD1Migrations, env } from 'cloudflare:test'

await applyD1Migrations(env.DB, env.TEST_MIGRATIONS)

// Most tests are not about the break after a treatment, and book times that touch. buffer.test.ts sets its own.
await env.DB.exec('UPDATE treatments SET buffer_min = 0')
// Likewise the treatments kept for regulars; permanent-only.test.ts marks its own.
await env.DB.exec('UPDATE treatments SET permanent_only = 0')
