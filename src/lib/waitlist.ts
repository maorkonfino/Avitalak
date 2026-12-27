import { toLocal } from './time'

export const PARTS = {
  any: { label: 'כל שעה', from: 0, to: 1440 },
  morning: { label: 'בוקר (עד 12:00)', from: 0, to: 720 },
  noon: { label: 'צהריים (12:00 עד 16:00)', from: 720, to: 960 },
  evening: { label: 'אחר הצהריים (מ-16:00)', from: 960, to: 1440 },
} as const

export type Part = keyof typeof PARTS

export const isPart = (v: string): v is Part => Object.hasOwn(PARTS, v)

export function inPart(ms: number, part: Part): boolean {
  const { minutes } = toLocal(ms)
  return minutes >= PARTS[part].from && minutes < PARTS[part].to
}

export const MAX_RANGE_DAYS = 30
