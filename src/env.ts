export type Env = {
  DB: D1Database
  SESSION_SECRET: string
  ADMIN_EMAILS: string
  RESEND_API_KEY?: string
  SITE_URL: string
  MAIL_FROM: string
}
