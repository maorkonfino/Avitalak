export const CONTACT = {
  phone: '054-6714655',
  whatsapp: '972546714655',
  email: 'avital546@gmail.com',
  instagram: 'https://www.instagram.com/avita.lak/',
  facebook: 'https://www.facebook.com/ak.avital',
}

export const CANCEL_POLICY = 'ביטול תור עד 24 שעות ממועד התור. ביטול מאוחר יותר יחויב בתשלום מלא.'

export const price = (ils: number) => `${ils.toLocaleString('en-US')} ₪`

/** A treatment's or an appointment's price. Words, not a dash, which right-to-left text shows back to front. */
export const priceOf = (x: { price_ils: number; price_max_ils?: number | null }) =>
  x.price_max_ils ? `${x.price_ils.toLocaleString('en-US')} עד ${price(x.price_max_ils)}` : price(x.price_ils)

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
