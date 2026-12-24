# Avital clinic site: design

Status: approved. The owner said to start on 2026-12-24.

## Intent

Replace the Wix site `avitalak.co.il` with a site the owner fully controls, with no
monthly fees, fitted to how Avital Abramov Konfino's one-person clinic works
(brows, lashes, nails, courses), and better and more modern than what is there now.

## Goals

- Clients see treatments and prices, book a free slot, and manage their own booking.
- The clinic is run from a phone: calendar, treatments, prices, hours, clients, messages.
- Changing a price or opening hours never needs a developer.
- Two appointments can never overlap.
- One treatment per booking; combinations are their own treatments.

## Non-goals

- Online card payments. Clients pay at the clinic.
- Automatic WhatsApp or SMS. These cost money.
- More than one practitioner or location.
- Online course content.

## Anti-goals

- Any recurring fee. The domain (paid until 28-07-2030) is the only cost.
- Losing bookings or client data.
- Storing medical information.

## Approaches

| | Approach | Trade-off |
|---|---|---|
| **A (chosen)** | New build on Cloudflare Workers + D1 | Free, does not sleep, no ban on business use found. Tight per-request CPU limit, so no passwords. |
| B | Existing Next.js code on Netlify + Neon | Less rewriting. Credit-based free plan, business terms not checked. |
| C | Vercel Hobby + Supabase Free | Least work. Vercel's terms limit the free plan to non-commercial use. |

The owner does not need the old code or database kept, so A was chosen as the best result.

## Constraints

- Workers Free: 10 ms CPU per request, 100,000 requests a day, 5 cron triggers.
- D1 Free: 500 MB per database, 5 million rows read and 100,000 written a day.
- Resend Free: 100 emails a day, 3,000 a month.
- Hebrew, right to left, mobile first. Times are `Asia/Jerusalem`, including daylight saving.
- The GitHub repo is public: no secrets, client data or admin addresses in it.
- Cloudflare's terms take a new version on 15-01-2027. Read it before launch.

## The build

Same repository, written from scratch. The old app is removed (it stays in git history). TypeScript
throughout: prerendered pages with small interactive parts for booking and
management, a small API on a Worker, D1 for data. The builder picks libraries.

### Public pages

- **Home:** treatments by category (brows, lashes, nails, packages, specials) with
  duration, price and a book button; short about section; contact.
- **About**, **Courses**, **Policies** (cancellation, privacy, accessibility).
- Contact: 054-6714655, WhatsApp, avital546@gmail.com, Instagram `avital_ak`,
  Facebook `avitalak`, studio address as shown on the Wix service pages.
- Look: keep the design and feel of the live Wix site (logo, cream background,
  warm brown, centred and airy layout, its page structure), with improvements. Reuse `public/logo.avif` and `public/avital-photo.avif`. Do not copy Wix
  stock images.
- Starting content: the 31 treatments and 3 courses as they are on the live site
  (names, durations, prices), and its About text. The live site wins over the old
  `prisma/seed.ts` where they differ.
- The microblading package (1,600 ILS, valid 3 months) is shown as an offer with a
  WhatsApp button. No package tracking.

### Booking

1. Pick a treatment, then a day and time from real availability.
2. Enter name, phone, email; accept the cancellation policy; optionally opt in to offers.
3. Enter the 6-digit code emailed to them. The booking is confirmed immediately.

- Availability comes from weekly opening hours (several intervals per day),
  one-off closures or extra hours, optional per-treatment days, treatment duration,
  and existing appointments. Overlap is enforced in the database write, not only on screen.
- Settings with starting values: slots every 15 minutes, book up to 60 days ahead,
  at least 12 hours ahead, no gap between appointments.
- **My account:** upcoming and past appointments, cancel or move. Allowed until
  24 hours before; later, the page says to contact Avital and that the full price
  is due, as the current policy states.
- **Waiting list:** a client asks to hear about a treatment on a date. When time
  frees up, everyone waiting gets an email and the first to book takes it.

### Sign-in

Emailed one-time code for everyone. Codes expire, are stored hashed, and attempts
and sends are rate limited. Management access is limited to addresses held in a
server secret. Every API call checks that the caller owns the record or is the admin.

### Management

- **Today and calendar:** day and week views; add, move, cancel; mark done or no-show.
  Booking by hand needs only a name and phone.
- **Treatments:** add, edit, price, duration, category, order, hide.
- **Hours:** weekly hours, days off, extra hours.
- **Clients:** search, history, private notes (no medical details), offers opt-in.
- **Messages:** write to one client or to all who opted in; edit the automatic texts;
  a WhatsApp button on every client that opens a prepared message.
- **Waiting list** and **settings**.
- **Backup:** download all data as a file.
- **Phone calendar feed** (my proposal): a private link that shows appointments in
  the phone's own calendar.

### Messages

| When | To |
|---|---|
| Booking, change, cancellation | Client |
| New booking, client change or cancellation | Avital |
| Day before the appointment | Client |
| Time freed up | Waiting list |

Sent through Resend from the clinic's domain. All mail goes through a queue that
sends sign-in codes and appointment messages first; bulk messages take what is left
of the daily 100 and continue the next day. Bulk messages carry an unsubscribe link.
A failed send is retried and shown in management.

### Testing

Automated tests for availability, overlap, time zone and daylight saving, the
24-hour rule, access control and the mail queue. A run through booking and
management on a phone-sized screen before launch.

## Order of work

1. Public pages and data.
2. Booking and sign-in.
3. Management.
4. Messages, waiting list, backup.
5. Launch.

## Launch

- Build and test on a free `workers.dev` address while Wix stays live.
- The owner creates the Cloudflare and Resend accounts and holds the LiveDNS login.
- Sending to real clients needs the domain verified in Resend (DNS records).
- Switch over: import the Wix client list once (name, phone, email; offers opt-in
  off unless Wix shows consent; duplicates matched by email, then phone; no past
  history), enter upcoming Wix appointments by hand in management, then point the name servers at Cloudflare. Cancel Wix after a check.

## Left to the builder

Libraries, data model, visual details, wording of screens and default messages.
