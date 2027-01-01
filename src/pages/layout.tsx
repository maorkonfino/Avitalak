import type { Child } from 'hono/jsx'
import { html } from 'hono/html'
import type { User } from '../env'
import { CONTACT, waLink } from '../lib/text'

export function Layout({ title, user, children, admin }: { title: string; user?: User | null; children?: Child; admin?: boolean }) {
  return (
    <>
      {html`<!DOCTYPE html>`}
      <html lang="he" dir="rtl">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <meta name="description" content="אביטל אברמוב קונפינו: גבות, ריסים, ציפורניים, קורסים והשתלמויות. קביעת תור אונליין." />
          <title>{`${title} | Avital`}</title>
          {/* What WhatsApp and Facebook show for a shared link. The picture's address must be complete. */}
          <meta property="og:type" content="website" />
          <meta property="og:locale" content="he_IL" />
          <meta property="og:title" content="אביטל אברמוב קונפינו · גבות, ריסים וציפורניים" />
          <meta property="og:description" content="טיפוח במראה טבעי. קביעת תור אונליין." />
          <meta property="og:image" content="https://avitalak.co.il/share-image" />
          <link rel="icon" href="/icon.png" />
          <link rel="apple-touch-icon" href="/apple-touch-icon.png" />
          {/* Management saves as an app of its own, opening on the calendar. */}
          <link rel="manifest" href={admin ? '/admin.webmanifest' : '/app.webmanifest'} />
          <meta name="apple-mobile-web-app-title" content={admin ? 'ניהול' : 'Avital'} />
          <meta name="theme-color" content="#f8f4f1" />
          <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Assistant:wght@300;400;600;700&display=swap" />
          <link rel="stylesheet" href="/style.css" />
          <script src="/forms.js" defer></script>
          <script src="/dates.js" defer></script>
        </head>
        <body class={admin ? 'admin' : ''}>
          <a class="skip" href="#content">דילוג לתוכן</a>
          {admin ? (
            <>
              {/* Management is a tool, not the shop front: a slim header and no footer. */}
              <header class="bar-head">
                <a href="/admin" class="logo"><img src="/logo.avif" alt="avital ניהול" width="90" height="40" /></a>
                <span>
                  <a href="/account">החשבון שלי</a>
                  <a href="/">לאתר</a>
                </span>
              </header>
              <main id="content">{children}</main>
            </>
          ) : (
            <>
              <header>
                {/* First in the row, so it sits on the right, where Hebrew reading starts. */}
                <a class={user ? 'account' : 'account signin'} href={user ? '/account' : '/login'} aria-label={user ? 'האזור שלי' : 'להתחברות'}>
                  <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true">
                    <circle cx="12" cy="8" r="4" />
                    <path d="M4 21c1-4.5 4.5-6 8-6s7 1.5 8 6" />
                  </svg>
                  {!user && <span>התחברות</span>}
                </a>
                <a href="/" class="logo">
                  <img src="/logo.avif" alt="avital - כשהיופי טבעי לך" width="136" height="60" />
                </a>
                <nav aria-label="ראשי">
                  <a href="/#book">קביעת תור</a>
                  <a href="/courses">קורסים</a>
                  <a href="/about">עלי</a>
                  {user?.isAdmin && <a href="/admin">ניהול</a>}
                </nav>
              </header>
              <main id="content">{children}</main>
              <footer>
                <img src="/logo.avif" alt="" width="100" height="44" />
                <p>אביטל אברמוב קונפינו · עלי זהב</p>
                <p><a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a></p>
                <p><a href={`tel:${CONTACT.phone}`}>{CONTACT.phone}</a></p>
                <p class="social">
                  <a href={waLink(CONTACT.phone, 'היי אביטל')}>WhatsApp</a>
                  <a href={CONTACT.instagram}>Instagram</a>
                  <a href={CONTACT.facebook}>Facebook</a>
                </p>
                <p><a href="/policies">מדיניות ביטולים, פרטיות ונגישות</a></p>
              </footer>
            </>
          )}
        </body>
      </html>
    </>
  )
}
