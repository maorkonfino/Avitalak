import { hmac } from '../auth/hash'
import type { Env } from '../env'

/** Signed with the start time, so a link from before the appointment moved no longer works. */
export async function confirmToken(env: Env, a: { id: number; start_ms: number }): Promise<string> {
  return `${a.id}-${(await hmac(env.SESSION_SECRET, `confirm:${a.id}:${a.start_ms}`)).slice(0, 32)}`
}
