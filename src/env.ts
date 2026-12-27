export type Env = {
  DB: D1Database
  SESSION_SECRET: string
  ADMIN_EMAILS: string
  RESEND_API_KEY?: string
  SITE_URL: string
  MAIL_FROM: string
  /** The service account's whole JSON key, and the address of her calendar. Both or neither. */
  GOOGLE_SERVICE_ACCOUNT?: string
  GOOGLE_CALENDAR_ID?: string
}

export type User = { email: string; isAdmin: boolean }

export type App = { Bindings: Env; Variables: { user: User | null } }
