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
          <link rel="icon" href="/icon.png" />
          <link rel="apple-touch-icon" href="/icon.png" />
          <link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="" />
          <link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Assistant:wght@300;400;600;700&display=swap" />
          <link rel="stylesheet" href="/style.css" />
        </head>
        <body class={admin ? 'admin' : ''}>
          <a class="skip" href="#content">דילוג לתוכן</a>
          <header>
            <a href="/" class="logo">
              <img src="/logo.avif" alt="avital - כשהיופי טבעי לך" width="182" height="80" />
            </a>
            <nav aria-label="ראשי">
              <a href="/">דף בית</a>
              <a href="/#book">קביעת תור</a>
              <a href="/courses">קורסים</a>
              <a href="/about">עלי</a>
              {user?.isAdmin && <a href="/admin">ניהול</a>}
              <a class="signin" href={user ? '/account' : '/login'}>{user ? 'האזור שלי' : 'להתחברות'}</a>
            </nav>
          </header>
          <main id="content">{children}</main>
          <footer>
            <img src="/logo.avif" alt="" width="100" height="44" />
            <p><a href={`mailto:${CONTACT.email}`}>{CONTACT.email}</a></p>
            <p><a href={`tel:${CONTACT.phone}`}>{CONTACT.phone}</a></p>
            <p>{CONTACT.address}</p>
            <p class="social">
              <a href={waLink(CONTACT.phone, 'היי אביטל')}>WhatsApp</a>
              <a href={CONTACT.instagram}>Instagram</a>
              <a href={CONTACT.facebook}>Facebook</a>
            </p>
            <p><a href="/policies">ביטולים, פרטיות ונגישות</a></p>
          </footer>
        </body>
      </html>
    </>
  )
}
