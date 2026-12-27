export const CONTACT = {
  phone: '054-6714655',
  whatsapp: '972546714655',
  email: 'avital546@gmail.com',
  instagram: 'https://www.instagram.com/avita.lak/',
  facebook: 'https://www.facebook.com/ak.avital',
  address: 'מגע מרפא, איזמרגד 134, עלי זהב',
}

export const CANCEL_POLICY = 'ביטול תור עד 24 שעות ממועד התור. ביטול מאוחר יותר יחויב בתשלום מלא.'

export const price = (ils: number) => `${ils.toLocaleString('en-US')} ₪`

export function duration(min: number): string {
  const h = Math.floor(min / 60)
  const m = min % 60
  const hours = h === 0 ? '' : h === 1 ? 'שעה' : h === 2 ? 'שעתיים' : `${h} שעות`
  const minutes = m === 0 ? '' : `${m} דקות`
  return hours && minutes ? `${hours} ו-${minutes}` : hours || minutes
}

/** A link that opens WhatsApp with a ready message; the sender still presses send. */
export function waLink(phone: string, text: string): string {
  const digits = phone.replace(/\D/g, '')
  const international = digits.startsWith('972') ? digits.replace(/^9720/, '972') : digits.replace(/^0/, '972')
  return `https://wa.me/${international}?text=${encodeURIComponent(text)}`
}
