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
4. `SITE_URL` in `wrangler.jsonc` is the site's public address (currently the `workers.dev` one).
5. `npm run deploy`

Email: `MAIL_FROM` in `wrangler.jsonc` starts as `onboarding@resend.dev`, which Resend delivers only to
your own Resend account address. To write to clients, verify `avitalak.co.il` in Resend (add its DNS
records where the domain's DNS is today, and again in Cloudflare after moving the name servers), then
change `MAIL_FROM` to `Avital <noreply@avitalak.co.il>`.

If `wrangler d1 create` offers to edit the config, answer no and paste the id yourself.

## Management

יומן is a day or week grid: tap a free half hour to book a client or block the time. המתנה offers each waiting
client the free times that fit, to book in one tap. סיכום is income by month, from list prices. תמונות replaces the photos on the site; uploaded
photos live in the database and are not part of the backup download, so keep the originals.

## Send email from her Gmail

The site asks for one permission, to send: it cannot read any mail. Once connected it sends from that address
instead of through Resend.

1. In the Google Cloud project (the same one as the calendar) enable **Gmail API**.
2. Google Auth Platform: set up the consent screen, audience **External**, then **Publish app**. Left in
   "Testing", the permission expires after 7 days.
3. Clients, create an OAuth client of type **Web application**, with the redirect URI
   `<SITE_URL>/connect-gmail/callback`.
4. In Cloudflare add the secrets `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Her address must be in
   `ADMIN_EMAILS`.
5. She opens `<SITE_URL>/connect-gmail`, chooses her account, passes the "unverified app" screen
   (Advanced) and allows sending.

A password change or withdrawn permission stops sending; messages wait in the queue and ניהול shows a
warning. The site keeps its own limit of 300 messages a day.

## Text messages (SMS)

Every message a client gets by email is also sent by SMS from her number, through
[TextMe](https://textme.co.il). Sign-in codes and the notices to her are email only. Without the two secrets
below the feature is off.

1. Open a TextMe account, buy credit, and verify her number as a sender.
2. In TextMe: Settings, API Token Management, create a token. It expires after two years.
3. `npx wrangler secret put TEXTME_USERNAME` and `npx wrangler secret put TEXTME_TOKEN`.
4. In management, under הגדרות, press **שליחת SMS בדיקה אליי**.

Promotions go by SMS only to clients who agreed to SMS specifically.

## Her Google Calendar

Appointments are written into her own calendar (moved and removed with them), and times she is busy there
are not offered to clients. The site asks only for free and busy times, never reads what her events are, and
changes only the events it made. Busy times are read every 5 minutes and once more at the moment of booking.
Without the two secrets below the feature is off.

1. At [console.cloud.google.com](https://console.cloud.google.com) create a project (no billing needed) and
   enable **Google Calendar API**.
2. IAM & Admin, Service Accounts: create one (no roles), then Keys, Add key, JSON. Keep the file private.
3. In Google Calendar on a computer: her calendar, Settings and sharing, share with the service account's
   address, permission **Make changes to events**.
4. In Cloudflare (the Worker, Settings, Variables and Secrets) add two secrets: `GOOGLE_SERVICE_ACCOUNT`
   (the whole content of the JSON file) and `GOOGLE_CALENDAR_ID` (her calendar's address, usually her Gmail).
5. In management, under הגדרות, press **עדכון עכשיו**.

All-day events are "Free" by default in Google: mark them "Busy" to block the day. Booking by hand in
management ignores her Google calendar.

## Moving from Wix

1. Try everything on the `workers.dev` address while Wix stays live.
2. In management, set the real opening hours.
3. Export contacts from Wix (CSV) and import them under לקוחות.
4. Enter the upcoming Wix appointments by hand under יומן.
5. In Cloudflare add the domain; at LiveDNS change the name servers to the two Cloudflare gives you.
6. Attach `avitalak.co.il` and `www.avitalak.co.il` to the Worker (Settings, Domains), update `SITE_URL`, deploy again.
7. Check a booking end to end, then cancel Wix.

## Limits of the free plan

The site sends up to 300 emails a day, and messages to everyone stop at 200 a day and continue the next day.
Without Gmail, Resend's free plan allows 100 a day, 3,000 a month.
Download a backup now and then from הגדרות: the database keeps only 7 days of history.
