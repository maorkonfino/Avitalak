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
  /** The OAuth client used to send from her Gmail. Both or neither. */
  GOOGLE_CLIENT_ID?: string
  GOOGLE_CLIENT_SECRET?: string
  /** The TextMe account that sends text messages from her number. Both or neither. */
  TEXTME_USERNAME?: string
  TEXTME_TOKEN?: string
}

export type User = { email: string; isAdmin: boolean }

export type App = { Bindings: Env; Variables: { user: User | null } }
