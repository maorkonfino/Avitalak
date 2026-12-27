import { Hono, type Context } from 'hono'
import { deleteCookie, getCookie, setCookie } from 'hono/cookie'
import { isAdminEmail } from '../auth/session'
import { normalizeEmail } from '../db/clients'
import type { App } from '../env'
import { gmailConfigured, saveConnection, SCOPE, TOKEN_URL } from '../mail/gmail'
import { Layout } from './layout'

/*
 * Needs no site sign-in, because until this is done no sign-in code can be sent.
 * Google says who approved, and only an address on the admin list is accepted.
 */
export const gmailConnect = new Hono<App>()

const COOKIE = { httpOnly: true, secure: true, sameSite: 'Lax', path: '/connect-gmail' } as const
const redirectUri = (c: Context<App>) => `${c.env.SITE_URL}/connect-gmail/callback`

gmailConnect.use('/connect-gmail/*', async (c, next) => {
  if (!gmailConfigured(c.env)) return c.notFound()
  await next()
})

const page = (c: Context<App>, text: string, status: 200 | 400 = 200, retry = false) =>
  c.html(
    <Layout title="חיבור Gmail" user={c.get('user')}>
      <section class="panel center">
        <h1>שליחת דוא"ל מהאתר</h1>
        <p class={status === 200 ? '' : 'error'}>{text}</p>
        {retry && (
          <>
            <p><a class="button" href="/connect-gmail/go">חיבור ל-Gmail</a></p>
            <p class="muted">אם Google מציג שהאפליקציה לא אומתה: "מתקדם" (Advanced), ואז המשך לאתר. זו האפליקציה של האתר עצמו.</p>
          </>
        )}
      </section>
    </Layout>,
    status,
  )

gmailConnect.get('/connect-gmail', (c) => {
  if (!gmailConfigured(c.env)) return c.notFound()
  return page(c, 'קודי כניסה, אישורי תור ותזכורות יישלחו מהכתובת שלך. האתר מקבל הרשאה לשלוח בלבד, ולא לקרוא דוא"ל.', 200, true)
})

gmailConnect.get('/connect-gmail/go', (c) => {
  const state = crypto.randomUUID()
  setCookie(c, 'gmail_state', state, { ...COOKIE, maxAge: 600 })
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth')
  url.search = new URLSearchParams({
    client_id: c.env.GOOGLE_CLIENT_ID!,
    redirect_uri: redirectUri(c),
    response_type: 'code',
    scope: SCOPE,
    access_type: 'offline',
    prompt: 'consent',
    state,
  }).toString()
  return c.redirect(url.toString())
})

gmailConnect.get('/connect-gmail/callback', async (c) => {
  const state = getCookie(c, 'gmail_state')
  deleteCookie(c, 'gmail_state', COOKIE)
  const failed = (text: string) => page(c, text, 400, true)
  const code = c.req.query('code')
  if (!state || state !== c.req.query('state') || !code) return failed('החיבור לא הושלם. נסי שוב.')

  const res = await fetch(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      client_id: c.env.GOOGLE_CLIENT_ID!,
      client_secret: c.env.GOOGLE_CLIENT_SECRET!,
      redirect_uri: redirectUri(c),
    }),
  })
  if (!res.ok) return failed('Google לא אישר את החיבור. נסי שוב.')
  const tokens = await res.json<{ refresh_token?: string; scope?: string; id_token?: string }>()
  // Received straight from Google over TLS, so its contents need no signature check.
  const claims = JSON.parse(atob((tokens.id_token?.split('.')[1] ?? 'e30').replace(/-/g, '+').replace(/_/g, '/'))) as {
    email?: string
    email_verified?: boolean
  }
  const email = normalizeEmail(claims.email ?? '')
  if (!claims.email_verified || !isAdminEmail(c.env, email)) return failed('הכתובת הזו אינה מורשית לנהל את האתר.')
  if (!tokens.scope?.split(' ').includes('https://www.googleapis.com/auth/gmail.send') || !tokens.refresh_token) {
    return failed('לא ניתנה הרשאה לשלוח דוא"ל. נסי שוב וסמני את ההרשאה.')
  }
  await saveConnection(c.env, email, tokens.refresh_token)
  return page(c, `מחובר. מעכשיו הדוא"ל מהאתר נשלח מ-${email}.`)
})
