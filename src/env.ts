export type Env = {
  DB: D1Database
  SESSION_SECRET: string
  ADMIN_EMAILS: string
  RESEND_API_KEY?: string
  SITE_URL: string
  MAIL_FROM: string
}

export type User = { email: string; isAdmin: boolean }

export type App = { Bindings: Env; Variables: { user: User | null } }
