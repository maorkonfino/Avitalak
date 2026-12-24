# Avital Clinic Site Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the Wix site with a free-to-run booking and management site on Cloudflare.

**Architecture:** One Cloudflare Worker renders HTML on the server (so edited prices and hours show at once), writes to D1, and queues email. A single 5-minute cron sends mail and reminders. Little client JavaScript.

**Tech Stack:** TypeScript, Hono with `hono/jsx`, D1 (plain SQL, no ORM), static assets, Resend HTTP API, Vitest with `@cloudflare/vitest-pool-workers`, Wrangler.

**Spec:** `docs/superpowers/specs/2026-12-24-clinic-site-design.md`

## Global Constraints

- Free tiers only: 10 ms CPU per request, at most 50 D1 queries and 50 subrequests per invocation, 100 bound parameters per query (bulk writes use `json_each`), 100 emails a day, 3,000 a month.
- Hebrew, `dir="rtl"`, mobile first. Time zone `Asia/Jerusalem`; instants stored as UTC epoch milliseconds.
- Look and feel of the live Wix site: logo, cream background, warm brown, centred airy layout, same page structure. No Wix stock images.
- Public repo: no secrets, client data or admin addresses. Secrets: `SESSION_SECRET`, `ADMIN_EMAILS`, `RESEND_API_KEY`; locally in git-ignored `.dev.vars`.
- No medical information is collected or stored.
- Booking settings defaults: slot step 15 min, horizon 60 days, minimum notice 12 h, gap 0 min. Client self-cancel or move until 24 h before.
- One treatment per booking.
- Contact: 054-6714655, `https://wa.me/972546714655`, avital546@gmail.com, Instagram `avital_ak`, Facebook `avitalak`.
- Every non-GET request must carry an `Origin` equal to the site's own. Session cookie: `HttpOnly; Secure; SameSite=Lax`.
- Commits use the repo's local git identity and end with `Co-Authored-By: Claude Sonnet 5.6 <noreply@anthropic.com>`. Work on branch `rebuild`. Do not push or deploy without the owner asking.

## Review Focus

1. Someone requests sign-in codes for many addresses: the daily email allowance must not run out (Task 6 test).
2. Two clients confirm the same slot: one succeeds, the other is told to pick again (Task 4).
3. Daylight-saving days (26-03-2027, 31-10-2027): offered times stay correct local times (Tasks 1, 3).
4. Email typed with capitals or spaces, or an imported client with the same address: one client record (Tasks 7, 10).
5. Text containing `<script>` in a name or message: shown as text, never run (Task 8).

## Files

```
wrangler.jsonc, package.json, tsconfig.json, vitest.config.ts
migrations/0001_init.sql, 0002_content.sql
public/            style.css, booking.js, logo.avif, avital-photo.avif
src/index.ts       app wiring + scheduled()
src/env.ts
src/lib/           time.ts, availability.ts, text.ts
src/db/            treatments.ts, schedule.ts, appointments.ts, clients.ts
src/auth/          codes.ts, session.ts, guard.ts
src/mail/          outbox.ts, templates.ts, resend.ts, jobs.ts
src/pages/         layout.tsx, public.tsx, booking.tsx, account.tsx
src/admin/         calendar.tsx, treatments.tsx, hours.tsx, clients.tsx, messages.tsx, system.tsx
test/              one file per task
```

---

### Task 1: Project scaffold and time helpers

**Files:** Delete the old app (`app/ components/ lib/ prisma/ types/`, Next/Tailwind/ESLint/PostCSS/Vercel configs, `package*.json`, `.env.example`, `DEPLOY*.md`). Keep `public/logo.avif`, `public/avital-photo.avif`, `docs/`. Create `package.json`, `tsconfig.json`, `wrangler.jsonc` (D1 binding `DB`, assets `./public`, cron `*/5 * * * *`), `vitest.config.ts`, `src/index.ts`, `src/env.ts`, `src/lib/time.ts`, `test/time.test.ts`, `.gitignore` (add `.dev.vars`, `.wrangler`).

**Interfaces — Produces:**
- `type Env = { DB: D1Database; SESSION_SECRET: string; ADMIN_EMAILS: string; RESEND_API_KEY?: string; SITE_URL: string; MAIL_FROM: string }`
- `toUtc(date: string /* YYYY-MM-DD */, minutes: number): number`
- `toLocal(ms: number): { date: string; minutes: number; weekday: number /* 0=Sun */ }`
- `addDays(date: string, n: number): string`, `formatHe(ms: number): string`
- `app` (Hono) exported from `src/index.ts`

- [ ] Create branch `rebuild`, remove the old app, scaffold, `npm install` current stable versions. Read the current `vitest-pool-workers` docs for the config shape.
- [ ] Failing tests:

```ts
expect(toUtc('2027-01-10', 9*60)).toBe(Date.UTC(2027,0,10,7,0))   // winter +2
expect(toUtc('2027-07-11', 9*60)).toBe(Date.UTC(2027,6,11,6,0))   // summer +3
expect(toLocal(toUtc('2027-03-26', 10*60))).toMatchObject({ date:'2027-03-26', minutes:600 })
expect(toLocal(toUtc('2027-10-31', 10*60))).toMatchObject({ date:'2027-10-31', minutes:600 })
expect(addDays('2027-02-28', 1)).toBe('2027-03-01')
```

- [ ] `npm test` fails; implement with one cached `Intl.DateTimeFormat`; `npm test` passes; `npx tsc --noEmit` clean.
- [ ] Commit `chore: start clinic site on Cloudflare Workers`.

### Task 2: Schema and site content

**Files:** Create `migrations/0001_init.sql`, `migrations/0002_content.sql`, `src/db/treatments.ts`, `src/db/schedule.ts`, `test/content.test.ts`.

**Schema (all tables):**
- `clients(id, name, phone, email UNIQUE, notes, marketing_opt_in, created_at)` — `email` nullable, stored lowercased and trimmed
- `treatments(id, name, category, duration_min, price_ils, sort, active, days)` — `category` in `brows|lashes|nails|packages|specials|courses`; `days` nullable CSV of weekdays
- `weekly_hours(id, weekday, start_min, end_min)`; `overrides(id, date, closed, start_min, end_min)`
- `appointments(id, client_id, treatment_id, treatment_name, price_ils, start_ms, end_ms, status, created_at, updated_at)` — status `booked|cancelled|done|no_show`
- `waitlist(id, client_id, treatment_id, date, created_at)` unique on the first three
- `sessions(token_hash, email, expires_ms)`; `codes(email, code_hash, expires_ms, attempts, created_ms, ip)`
- `outbox(id, priority, to_email, subject, body, dedupe_key UNIQUE, status, attempts, created_ms, sent_ms, error)`
- `templates(key, subject, body)`; `settings(key, value)`

**Interfaces — Produces:**
- `listTreatments(db, opts?: {includeHidden?: boolean}): Promise<Treatment[]>`, `getTreatment(db, id)`, `saveTreatment(db, t)`
- `getSettings(db): Promise<{slotStep:number; horizonDays:number; noticeHours:number; gapMin:number}>`
- `getHours(db, from: string, to: string): Promise<{weekly: Interval[][]; overrides: Override[]}>`, where `Interval = {start:number; end:number}`, `Override = {date:string; closed:boolean; start?:number; end?:number}`

- [ ] Capture from the live site with the browser: every treatment and course (name, category from the home-page tabs, duration, price, description), About text, policy text, studio address, colours and fonts. Write the data into `0002_content.sql` and note the colours and fonts at the top of `public/style.css`. Seed opening hours Sunday–Thursday 09:00–18:00.
- [ ] Failing test: 34 treatments, 3 of them `courses`; `הרמת גבות` is 30 min and 240; `getSettings` returns `{slotStep:15,horizonDays:60,noticeHours:12,gapMin:0}`.
- [ ] Implement, pass, commit `feat: add schema and site content`.

### Task 3: Availability

**Files:** Create `src/lib/availability.ts`, `test/availability.test.ts`.

**Interfaces — Produces:**
`slotsFor(input: {date: string; durationMin: number; treatmentDays: number[] | null; weekly: Interval[][]; overrides: Override[]; busy: {start_ms:number; end_ms:number}[]; settings: Settings; now: number; admin?: boolean}): number[]` (UTC start instants). Pure. `admin` skips notice and horizon.

An override marked `closed` removes the whole day; override rows with times replace that day's weekly hours.

- [ ] Failing tests (hours 09:00–12:00 unless stated): 60-min treatment gives starts 09:00 … 11:00 every 15 min (9 slots); a booking 10:00–10:30 removes starts 09:15–10:15 and keeps 09:00 and 10:30; `gapMin:15` also removes 09:00 and 10:30; two intervals never yield a slot spanning the break; closed override → `[]`; extra-hours override on a Saturday yields slots; a weekday not in `treatmentDays` → `[]`; slot 11 h ahead absent, 13 h ahead present; day 61 → `[]`; on 2027-03-26 the first slot's `toLocal().minutes` is 540.
- [ ] Implement, pass, commit `feat: compute free slots`.

### Task 4: Appointment writes

**Files:** Create `src/db/appointments.ts`, `src/db/clients.ts`, `test/appointments.test.ts`.

**Interfaces — Produces:**
- `book(db, {clientId, treatment, startMs, gapMin}): Promise<number | null>` (null = taken)
- `move(db, id, startMs, gapMin): Promise<boolean>`
- `setStatus(db, id, status)`, `between(db, fromMs, toMs): Promise<Appointment[]>`, `forClient(db, clientId)`
- `upsertClientByEmail(db, {email,name,phone,optIn?}): Promise<Client>`, `createClient(db, {name,phone,email?})`
- `canClientChange(startMs: number, now: number): boolean`

Overlap is one statement: `INSERT … SELECT … WHERE NOT EXISTS (SELECT 1 FROM appointments WHERE status='booked' AND start_ms < ?end AND end_ms > ?start)` with the gap applied; `move` is the matching `UPDATE`.

- [ ] Failing tests: two concurrent `book` calls for one slot give exactly one id; back-to-back bookings both succeed; a cancelled slot can be rebooked; `move` onto another booking returns false and leaves it unchanged; `move` overlapping only itself succeeds; `canClientChange` true at 24 h + 1 min, false at 24 h − 1 min; ` A@X.com ` and `a@x.com` upsert to one client.
- [ ] Implement, pass, commit `feat: store appointments without overlaps`.

### Task 5: Public pages

**Files:** Create `src/pages/layout.tsx`, `src/pages/public.tsx`, `public/style.css`, `test/public.test.ts`.

**Interfaces — Produces:** `Layout({title, user?, children})`; routes `GET / , /courses, /about, /policies`. Each treatment card links to `/book/:id`. Nav: דף בית, קביעת תור, קורסים, עלי, sign-in.

Home: logo header, category tabs (CSS/anchor, works without JS), card grid, microblading package offer (1,600 ₪, 3 months) with WhatsApp button, short about, contact footer. Policies: cancellation text from the live site, privacy, accessibility statement.

- [ ] Failing tests: `/` is 200, has `dir="rtl"`, lists `הרמת גבות` and `240`; a hidden treatment is absent; after `saveTreatment` with a new price the page shows it; `/courses` lists exactly the 3 courses.
- [ ] Implement, pass, run `npx wrangler dev`, compare with the Wix site at phone and desktop width, fix, commit `feat: add public pages`.

### Task 6: Mail queue

**Files:** Create `src/mail/outbox.ts`, `templates.ts`, `resend.ts`, `test/mail.test.ts`.

**Interfaces — Produces:**
- `enqueue(db, {to, subject, body, priority: 0|1|2, dedupeKey?}[]): Promise<void>` — 0 codes, 1 appointment mail, 2 bulk
- `flush(env, now): Promise<number>` — priority order; at most 20 per run; stops at 100 sent per UTC day; priority 2 stops at 70; 3 attempts, then `failed` with the error
- `render(db, key: 'booked'|'moved'|'cancelled'|'reminder'|'freed'|'admin_notice', vars: Record<string,string>): Promise<{subject,body}>` with `{{name}}` placeholders; defaults in code, overrides from `templates`
- Without `RESEND_API_KEY`, `flush` logs instead of sending.

- [ ] Failing tests: priority 0 goes before older priority 2; with 100 sent today nothing goes, and next day it does; with 70 sent only priorities 0 and 1 go; same `dedupeKey` queued once; three failures mark `failed`.
- [ ] Implement, pass, commit `feat: add email queue`.

### Task 7: Sign-in and access control

**Files:** Create `src/auth/codes.ts`, `session.ts`, `guard.ts`, `test/auth.test.ts`.

**Interfaces — Produces:**
- `requestCode(env, email, ip, now): Promise<{ok:true} | {ok:false; reason:'wait'|'limit'}>`
- `verifyCode(env, email, code, now): Promise<boolean>`
- `startSession(c, email)`, `endSession(c)`, `currentUser(c): Promise<{email:string; isAdmin:boolean} | null>`
- middleware `requireUser`, `requireAdmin`, `sameOrigin`

Limits: code 6 digits, valid 10 min, 5 attempts, one per 60 s and 5 per hour per email, 10 per hour per IP, 60 codes per day overall. Codes and session tokens stored as HMAC-SHA256 with `SESSION_SECRET`. Sessions 30 days.

- [ ] Failing tests: right code works once only; 6th attempt fails even when right; expired fails; second request within 60 s → `wait`; 61st code of the day → `limit`; address in `ADMIN_EMAILS` in any letter case is admin; `requireAdmin` returns 403 to a client; POST with a foreign `Origin` → 403.
- [ ] Implement, pass, commit `feat: add emailed-code sign-in`.

### Task 8: Booking and my account

**Files:** Create `src/pages/booking.tsx`, `account.tsx`, `public/booking.js`, `src/mail/jobs.ts`, `test/booking.test.ts`.

**Routes:** `GET /book/:id` (date picker, slots), `GET /api/slots?treatment=&date=`, `POST /book/:id/details` (name, phone, email, policy checkbox, optional opt-in → sends code), `POST /book/:id/confirm` (code → book, sign in), `GET /login`, `POST /login`, `GET /account`, `POST /account/:apptId/move|cancel`, `POST /waitlist`. A signed-in client skips the code.

**Interfaces — Produces:** `notify(env, kind: 'booked'|'moved'|'cancelled', apptId, byClient: boolean)` queues client mail, and admin mail when `byClient`; `onFreed(env, startMs, endMs)` queues `freed` to waitlist entries for that local date.

- [ ] Failing tests: full flow creates one appointment and queues client and admin mail; confirm for a taken slot returns the slot picker with a "no longer free" message and creates nothing; a time not in `slotsFor` is rejected; missing policy checkbox rejected; client B gets 404 moving or cancelling client A's appointment; cancel 23 h before is refused with the full-price text; cancelling queues `freed` to the waiting list once; a name `<script>x</script>` appears escaped.
- [ ] Implement, pass, try the flow on a phone-sized screen in `wrangler dev`, commit `feat: add online booking`.

### Task 9: Management — calendar, treatments, hours

**Files:** Create `src/admin/calendar.tsx`, `treatments.tsx`, `hours.tsx`, `test/admin-core.test.ts`.

**Routes (all `requireAdmin`):** `GET /admin?date=&view=day|week` (day default); new, move, cancel, done, no-show under `/admin/appointments`; `/admin/treatments` (add, edit, order, hide — no hard delete); `/admin/hours` (weekly intervals, days off, extra hours).

Manual booking needs name and phone only, may ignore notice and horizon, may not overlap. Client mail only when an email exists.

- [ ] Failing tests: every `/admin` route gives non-admins 403 or a sign-in redirect; manual booking with no email succeeds and queues no client mail; overlapping manual booking refused; closing a day with bookings lists them and leaves them booked; end before start in hours rejected; price `-5` or duration `0` rejected.
- [ ] Implement, pass, commit `feat: add calendar, treatment and hours management`.

### Task 10: Management — clients, messages, system

**Files:** Create `src/admin/clients.tsx`, `messages.tsx`, `system.tsx`, `src/lib/text.ts`, `test/admin-rest.test.ts`.

**Routes:** `/admin/clients` (search, history, notes with a "no medical details" hint, opt-in, WhatsApp link), `/admin/clients/import` (paste or upload Wix CSV), `/admin/messages` (one client or all opted in; edit templates; failed sends with retry), `/admin/waitlist`, `/admin/settings`, `/admin/backup` (JSON of clients, treatments, hours, appointments, waitlist, templates, settings), `GET /calendar/:token.ics`, `GET|POST /unsubscribe/:token`.

**Interfaces — Produces:** `waLink(phone, text): string`; `parseClientsCsv(text): {name,phone,email,optIn}[]`.

- [ ] Failing tests: `waLink('054-671 4655','היי')` starts `https://wa.me/972546714655?text=`; CSV with quoted commas and a BOM parses; importing twice adds no duplicates (email, then phone); opt-in is false unless the file says subscribed; bulk reaches only opted-in clients with email and each body has its own unsubscribe link; unsubscribe clears opt-in; wrong ics token → 404; backup requires admin and contains no sessions or codes.
- [ ] Check the column names in the real Wix export with the owner before finalising the parser.
- [ ] Implement, pass, commit `feat: add client, message and system management`.

### Task 11: Scheduled jobs and launch guide

**Files:** Modify `src/mail/jobs.ts`, `src/index.ts`; create `README.md`, `test/jobs.test.ts`.

**Interfaces — Produces:** `scheduled()` runs `queueReminders(env, now)` then `flush(env, now)` and deletes expired codes and sessions.

`queueReminders`: from 10:00 local, one reminder per `booked` appointment dated tomorrow, `dedupeKey = reminder:<id>:<startMs>`.

- [ ] Failing tests: nothing at 09:55; one at 10:00; no second one at 10:05; none for cancelled; a moved appointment gets a reminder for its new time.
- [ ] Implement, pass. Run the whole suite, `tsc --noEmit`, `npx wrangler deploy --dry-run`.
- [ ] `README.md`: local run, secrets, `wrangler login`, create D1, apply migrations, deploy, verify the Resend domain, then the spec's switch-over steps. No secrets or addresses of admins.
- [ ] Commit `feat: add reminders and launch guide`.
