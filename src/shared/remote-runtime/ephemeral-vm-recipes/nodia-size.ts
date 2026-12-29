export type NodiaSize = string

// Nodia validates the requested size against the current provider catalog.
export function isNodiaSize(value: unknown): value is NodiaSize {
  return typeof value === 'string' && /^[\w-]{1,128}$/.test(value)
}
