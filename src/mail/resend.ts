import type { Env } from '../env'
import { htmlFor } from './html'

/** The service is busy or out of quota: the message is fine and should wait. */
export class RetryLater extends Error {}

export async function send(env: Env, mail: { to: string; subject: string; body: string }): Promise<void> {
  if (!env.RESEND_API_KEY) {
    console.log(`[mail not sent, no RESEND_API_KEY] to=${mail.to} subject=${mail.subject}\n${mail.body}`)
    return
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
    body: JSON.stringify({ from: env.MAIL_FROM, to: mail.to, subject: mail.subject, text: mail.body, html: htmlFor(mail.body) }),
  })
  if (res.status === 429 || res.status >= 500) throw new RetryLater(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`)
  if (!res.ok) throw new Error(`Resend ${res.status}: ${(await res.text()).slice(0, 200)}`)
}
