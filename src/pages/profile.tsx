/*
 * What a client must give before booking: first and last name and a mobile. The email is proven at sign-in.
 */
import type { Client } from '../db/clients'
import { localMobile } from '../mail/sms'

export type Profile = { first: string; last: string; phone: string }

export const splitName = (name = '') => {
  const [first = '', ...rest] = name.trim().split(/\s+/)
  return { first, last: rest.join(' ') }
}

export const readProfile = (f: (name: string) => string): Profile => ({
  first: f('first_name'),
  last: f('last_name'),
  phone: f('phone'),
})

export const profileError = (p: Profile) =>
  !p.first || p.first.length > 40 ? 'חסר שם פרטי.'
  : !p.last || p.last.length > 40 ? 'חסר שם משפחה.'
  : !localMobile(p.phone) ? 'צריך מספר טלפון נייד תקין.'
  : ''

export const fullName = (p: Profile) => `${p.first} ${p.last}`

export const isComplete = (client: Client | null) =>
  !!client && !!splitName(client.name).last && !!localMobile(client.phone)

export const ProfileFields = ({ values }: { values?: Partial<Profile> }) => (
  <>
    <label>שם פרטי<input name="first_name" autocomplete="given-name" value={values?.first ?? ''} required maxlength={40} /></label>
    <label>שם משפחה<input name="last_name" autocomplete="family-name" value={values?.last ?? ''} required maxlength={40} /></label>
    <label>טלפון נייד<input name="phone" type="tel" autocomplete="tel" value={values?.phone ?? ''} required /></label>
  </>
)

/** The form's starting values for someone already known. */
export const profileOf = (client: Client | null) => (client ? { ...splitName(client.name), phone: client.phone } : undefined)
