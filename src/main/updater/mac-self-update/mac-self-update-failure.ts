/** Why one code per refusal: diagnostics and tests key on it, never on the message text. */
export type MacSelfUpdateFailureReason =
  | 'no-feed'
  | 'feed-not-swaplabs'
  | 'manifest-unavailable'
  | 'manifest-malformed'
  | 'signature-invalid'
  | 'source-mismatch'
  | 'arch-mismatch'
  | 'bundle-id-mismatch'
  | 'version-mismatch'
  | 'version-not-newer'
  | 'signing-identity-mismatch'
  | 'running-bundle-unsigned'
  | 'app-location-unwritable'
  | 'download-failed'
  | 'download-size-mismatch'
  | 'download-hash-mismatch'
  | 'extract-failed'
  | 'bundle-signature-invalid'
  | 'bundle-identity-mismatch'
  | 'bundle-version-mismatch'
  | 'offer-superseded'
  | 'nothing-staged'
  | 'helper-launch-failed'
  | 'install-state-unwritable'

/** How an update error should reach the card: whether retrying can help. */
export type UpdateErrorPresentation = {
  retryable?: boolean
}

export class MacSelfUpdateError extends Error {
  constructor(
    readonly reason: MacSelfUpdateFailureReason,
    message: string,
    readonly presentation: UpdateErrorPresentation = {}
  ) {
    super(message)
    this.name = 'MacSelfUpdateError'
  }
}

/**
 * Why by shape and not `instanceof`: the error is created by the engine and read by the updater
 * state machine, and test module resets (or any realm boundary) give the two different class objects.
 */
export function isMacSelfUpdateError(error: unknown): error is MacSelfUpdateError {
  return (
    error instanceof Error &&
    error.name === 'MacSelfUpdateError' &&
    'reason' in error &&
    typeof error.reason === 'string' &&
    'presentation' in error &&
    typeof error.presentation === 'object'
  )
}

/** Reads the card presentation off an error, or nothing for errors that carry none. */
export function readUpdateErrorPresentation(error: unknown): UpdateErrorPresentation {
  return isMacSelfUpdateError(error) ? error.presentation : {}
}

/** A download the engine refused because a check replaced its offer mid-flight: the card needs a fresh offer, not a retry of this one. */
export function isSupersededOfferFailure(error: unknown): boolean {
  return isMacSelfUpdateError(error) && error.reason === 'offer-superseded'
}

/** A failed download as the card shows it. */
export function downloadFailure(
  message: string,
  error: unknown
): { message: string } & UpdateErrorPresentation {
  return { message, ...readUpdateErrorPresentation(error) }
}

/**
 * Answers a superseded download with a fresh check; returns whether it did. Why a check: the one that
 * replaced the offer may have cleared the version Retry needs (its 'available' is dropped while a
 * download is under way), so nothing else can put the newer build back on the card.
 */
export function rechecksSuperseded(
  error: unknown,
  downloads: { invalidateActiveAttempt: () => void },
  updater: { recheck: () => void }
): boolean {
  if (!isSupersededOfferFailure(error)) {
    return false
  }
  downloads.invalidateActiveAttempt()
  updater.recheck()
  return true
}
