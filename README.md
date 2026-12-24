# Avital clinic site

Booking and management for `avitalak.co.il`, running on Cloudflare's free plan
(Workers and D1), with email through Resend.

## Run locally

```bash
npm install
cp .dev.vars.example .dev.vars   # put your own address in ADMIN_EMAILS
npm run dev                      # http://localhost:8787
```

Without `RESEND_API_KEY` no email is sent: sign-in codes appear in the terminal.

```bash
npm test
npm run typecheck
```

## Put it online

1. `npx wrangler login`
2. `npx wrangler d1 create avitalak`, then paste the printed id into `database_id` in `wrangler.jsonc`.
3. Secrets:
   ```bash
   openssl rand -hex 32 | npx wrangler secret put SESSION_SECRET
   npx wrangler secret put ADMIN_EMAILS      # who may manage the site, comma separated
   npx wrangler secret put RESEND_API_KEY
   ```
4. Set `SITE_URL` in `wrangler.jsonc` to the address the site will have (first the `workers.dev` one).
5. `npm run deploy`

Email: `MAIL_FROM` in `wrangler.jsonc` starts as `onboarding@resend.dev`, which Resend delivers only to
your own Resend account address. To write to clients, verify `avitalak.co.il` in Resend (add its DNS
records where the domain's DNS is today, and again in Cloudflare after moving the name servers), then
change `MAIL_FROM` to `Avital <noreply@avitalak.co.il>`.

If `wrangler d1 create` offers to edit the config, answer no and paste the id yourself.

## Moving from Wix

1. Try everything on the `workers.dev` address while Wix stays live.
2. In management, set the real opening hours.
3. Export contacts from Wix (CSV) and import them under לקוחות.
4. Enter the upcoming Wix appointments by hand under יומן.
5. In Cloudflare add the domain; at LiveDNS change the name servers to the two Cloudflare gives you.
6. Attach `avitalak.co.il` and `www.avitalak.co.il` to the Worker (Settings, Domains), update `SITE_URL`, deploy again.
7. Check a booking end to end, then cancel Wix.

## Limits of the free plan

100 emails a day, 3,000 a month. Messages to everyone stop at 40 a day and continue the next day.
Download a backup now and then from הגדרות: the database keeps only 7 days of history.
