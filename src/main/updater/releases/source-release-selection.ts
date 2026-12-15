import type { ReleaseSource } from '../../../shared/updater/release-sources'
import { releaseSelectionPolicy } from './updater-release-policy'

/** LOCAL: upstream's selection policy for one source; a perf check and a team's channel bind only the primary. */
export function selectSourceReleases(
  source: ReleaseSource,
  inputs: Parameters<typeof releaseSelectionPolicy>[0]
): ReturnType<typeof releaseSelectionPolicy> {
  if (source.prereleaseIdentifier === null) {
    return releaseSelectionPolicy(inputs)
  }
  const variant = inputs.variant === 'perf' ? 'default' : inputs.variant
  // Why: a non-primary source publishes only prereleases, whatever channel a team names.
  return { ...releaseSelectionPolicy({ ...inputs, variant }), includePrerelease: true }
}
