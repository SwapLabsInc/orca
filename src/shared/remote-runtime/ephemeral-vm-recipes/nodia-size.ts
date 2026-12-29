export const nodiaSizes = ['small', 'medium', 'large'] as const
export type NodiaSize = (typeof nodiaSizes)[number]
export const defaultNodiaSize: NodiaSize = 'medium'

export function isNodiaSize(value: unknown): value is NodiaSize {
  return nodiaSizes.some((size) => size === value)
}
