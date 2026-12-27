/** The places on the site that show a photo, with the stand-in shipped in public/. */
export const PHOTO_SLOTS = {
  hero: { label: 'תמונה ראשית', original: '/photos/hero.jpg' },
  brows: { label: 'גבות', original: '/photos/brows.jpg' },
  lashes: { label: 'ריסים', original: '/photos/lashes.jpg' },
  nails: { label: 'ציפורניים', original: '/photos/nails.jpg' },
  'gallery-1': { label: 'גלריה 1', original: '/photos/gallery-1.jpg' },
  'gallery-2': { label: 'גלריה 2', original: '/photos/gallery-2.jpg' },
  'gallery-3': { label: 'גלריה 3', original: '/photos/gallery-3.jpg' },
  'gallery-4': { label: 'גלריה 4', original: '/photos/gallery-4.jpg' },
  portrait: { label: 'התמונה שלי', original: '/avital-photo.avif' },
} as const

export type Slot = keyof typeof PHOTO_SLOTS

export const isSlot = (v: string): v is Slot => Object.hasOwn(PHOTO_SLOTS, v)

/** Where each slot's photo is, and which of them are hers. One query for the whole page. */
export async function photos(db: D1Database) {
  const { results } = await db.prepare('SELECT slot, updated_at FROM photos').all<{ slot: string; updated_at: number }>()
  const own = new Map(results.map((r) => [r.slot, r.updated_at]))
  return {
    /** A category she added has no stand-in: empty until she uploads one. */
    src: (slot: string) => (own.has(slot) ? `/photo/${slot}?v=${own.get(slot)}` : isSlot(slot) ? PHOTO_SLOTS[slot].original : ''),
    isOwn: (slot: string) => own.has(slot),
  }
}
